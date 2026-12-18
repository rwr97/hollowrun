import fs from 'fs';
import { spawn } from 'child_process';
import path from 'path';
import {
  FRIEND_INVITE_ACCEPT_TIMEOUT_MS,
  FRIEND_INVITE_POLL_INTERVAL_MS,
  FRIEND_INVITE_POLL_MIN_INTERVAL_MS,
  FRIEND_INVITE_STDOUT_LIMIT,
  IDLE_STOP_GRACE_MS,
  USER_DATA_DIRECTORY
} from './config.js';
import {
  clearRecentlyAcceptedFriends,
  getAccountProfilePreferences,
  normalizeRecentlyAcceptedFriends,
  recordRecentlyAcceptedFriends,
  setAccountProfilePreferences
} from './profile-preferences.js';
import { getConnectedSteamUser, getSteamPath } from './steam-account.js';
import { createSteamHelperEnvironment } from './worker-environment.js';
import { getWorkerDirectory } from './worker-path.js';
import {
  getPreparedWorkerExecutablePath,
  getWorkerExecutablePath,
  readWorkerResultLine
} from './workers.js';
import { runtime } from './runtime.js';

const FRIEND_INVITE_WATCHER_RESTART_MS = 2_000;
const FRIEND_INVITE_WATCHER_STALE_MS = 90_000;

function ensureFriendInviteState() {
  if (!runtime.friendInviteAutoAccept) {
    runtime.friendInviteAutoAccept = {
      steamId: '',
      running: false,
      loopArmed: false,
      lastRunAt: null,
      lastAccepted: 0,
      lastError: null,
      timer: null,
      inFlight: null,
      process: null,
      workerDir: '',
      stopRequested: false,
      killTimer: null,
      restartTimer: null,
      stdoutBuffer: '',
      startedAt: null,
      restartDeferred: false
    };
  }
  const state = runtime.friendInviteAutoAccept;
  if (typeof state.loopArmed !== 'boolean') state.loopArmed = false;
  if (!Object.prototype.hasOwnProperty.call(state, 'process')) state.process = null;
  if (typeof state.workerDir !== 'string') state.workerDir = '';
  if (typeof state.stopRequested !== 'boolean') state.stopRequested = false;
  if (!Object.prototype.hasOwnProperty.call(state, 'killTimer')) state.killTimer = null;
  if (!Object.prototype.hasOwnProperty.call(state, 'restartTimer')) state.restartTimer = null;
  if (typeof state.stdoutBuffer !== 'string') state.stdoutBuffer = '';
  if (!Object.prototype.hasOwnProperty.call(state, 'startedAt')) state.startedAt = null;
  if (typeof state.restartDeferred !== 'boolean') state.restartDeferred = false;
  return state;
}

export function normalizeFriendInviteAcceptResult(result, expectedSteamId) {
  if (result?.success !== true || String(result.steamId || '') !== String(expectedSteamId || '')) {
    return {
      success: false,
      reason: typeof result?.reason === 'string' ? result.reason : 'unavailable',
      accepted: 0,
      pending: 0,
      acceptedFriends: []
    };
  }
  const acceptedFriends = normalizeRecentlyAcceptedFriends(result.acceptedFriends);
  return {
    success: true,
    steamId: String(result.steamId),
    accepted: Math.max(0, Number(result.accepted) || acceptedFriends.length || 0),
    pending: Math.max(0, Number(result.pending) || 0),
    failed: Math.max(0, Number(result.failed) || 0),
    acceptedFriends
  };
}

function friendInvitePollDelayMs() {
  const configured = Number(FRIEND_INVITE_POLL_INTERVAL_MS);
  if (!Number.isFinite(configured) || configured <= 0) {
    return FRIEND_INVITE_POLL_MIN_INTERVAL_MS;
  }
  return Math.max(FRIEND_INVITE_POLL_MIN_INTERVAL_MS, Math.floor(configured));
}

function createFriendInviteWatcherEnvironment(environment = process.env, parentPid = process.pid) {
  const env = createSteamHelperEnvironment(environment);
  // Added after the hollowrun_* strip so the watcher exits if this process dies.
  if (Number.isInteger(parentPid) && parentPid > 0) {
    env.HOLLOWRUN_PARENT_PID = String(parentPid);
  }
  return env;
}

function clearFriendInviteStopRequest(workerDir) {
  if (!workerDir) return;
  try {
    const stopPath = path.join(workerDir, 'stop.request');
    if (fs.existsSync(stopPath)) fs.unlinkSync(stopPath);
  } catch {
    // Stale stop file is checked again before the next watcher start.
  }
}

function applyFriendInvitePassResult(state, rawResult) {
  const result = normalizeFriendInviteAcceptResult(rawResult, state.steamId);
  state.lastRunAt = Date.now();
  if (result.success) {
    state.lastAccepted = result.accepted;
    state.lastError = null;
    if (result.acceptedFriends?.length) {
      try {
        recordRecentlyAcceptedFriends(state.steamId, result.acceptedFriends, state.lastRunAt);
      } catch {
        // Preference persistence failure should not block the accept pass.
      }
    }
  } else {
    state.lastError = result.reason || 'unavailable';
  }
  return result;
}

function handleFriendInviteWatcherLine(state, line) {
  if (!line) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }

  if (message?.status === 'WATCHING_FRIEND_INVITES' && message?.success === true) {
    state.lastError = null;
    return;
  }
  if (message?.status === 'STOPPED') return;

  // Pass results include accepted/pending; startup/status lines do not.
  if (Object.prototype.hasOwnProperty.call(message || {}, 'accepted')
    || Object.prototype.hasOwnProperty.call(message || {}, 'reason')) {
    applyFriendInvitePassResult(state, message);
  }
}

function requestFriendInviteWatcherStop(state) {
  const child = state.process;
  if (!child || child.exitCode !== null || state.stopRequested) return;
  state.stopRequested = true;
  let signaled = false;
  try {
    if (state.workerDir) {
      fs.writeFileSync(path.join(state.workerDir, 'stop.request'), 'stop');
      signaled = true;
    }
  } catch {}
  // stdin may be ignored for the watcher; stop.request + kill grace are enough.
  try {
    if (child.stdin?.writable) {
      child.stdin.write('stop\n');
      child.stdin.end();
      signaled = true;
    }
  } catch {}
  if (!signaled) {
    try { child.kill('SIGKILL'); } catch {}
    return;
  }
  if (state.killTimer) clearTimeout(state.killTimer);
  state.killTimer = setTimeout(() => {
    try {
      if (child.exitCode === null) child.kill('SIGKILL');
    } catch {}
  }, IDLE_STOP_GRACE_MS);
  if (typeof state.killTimer.unref === 'function') state.killTimer.unref();
}

function scheduleFriendInviteWatcherRestart(state) {
  if (!state.loopArmed || state.restartTimer) return;
  if (runtime.activeSessions.size > 0) {
    state.restartDeferred = true;
    return;
  }
  state.restartDeferred = false;
  state.restartTimer = setTimeout(() => {
    state.restartTimer = null;
    if (!state.loopArmed) return;
    if (runtime.activeSessions.size > 0) {
      state.restartDeferred = true;
      return;
    }
    startFriendInviteWatcher(state.steamId, { restart: true });
  }, FRIEND_INVITE_WATCHER_RESTART_MS);
  if (typeof state.restartTimer.unref === 'function') state.restartTimer.unref();
}

function friendInviteWatcherIsStale(state, now = Date.now()) {
  const lastActivity = Number(state.lastRunAt) || Number(state.startedAt) || 0;
  if (!lastActivity) return false;
  const staleAfterMs = Math.max(
    FRIEND_INVITE_WATCHER_STALE_MS,
    friendInvitePollDelayMs() * 6,
    FRIEND_INVITE_ACCEPT_TIMEOUT_MS + friendInvitePollDelayMs()
  );
  return now - lastActivity >= staleAfterMs;
}

function startFriendInviteWatcher(expectedSteamId, { restart = false } = {}) {
  const state = ensureFriendInviteState();
  const steamId = String(expectedSteamId || '');
  if (!steamId) return false;

  if (state.process && state.process.exitCode === null) {
    if (state.steamId === steamId && !state.stopRequested) return true;
    // Shared worker dir cannot host two processes; stop first, then restart.
    state.steamId = steamId;
    requestFriendInviteWatcherStop(state);
    scheduleFriendInviteWatcherRestart(state);
    return true;
  }

  if (runtime.activeSessions.size > 0) {
    state.steamId = steamId;
    state.restartDeferred = true;
    return true;
  }

  if (!getWorkerExecutablePath()) {
    state.lastError = 'unavailable';
    return false;
  }

  const workerDir = getWorkerDirectory(USER_DATA_DIRECTORY, 'friend-invites');
  const workerExe = getPreparedWorkerExecutablePath(workerDir, 'friend-invites');
  if (!workerExe) {
    state.lastError = 'unavailable';
    return false;
  }

  clearFriendInviteStopRequest(workerDir);

  let child;
  try {
    // One long-lived watcher: avoids Windows CreateProcess wait-cursor flashes every poll.
    // stdin is ignored on purpose — stop via stop.request + parent PID only. A piped stdin
    // that later hits EOF would stop the C# watch loop after the first idle-command read.
    child = spawn(
      workerExe,
      ['--watch-friend-invites', steamId, String(friendInvitePollDelayMs())],
      {
        cwd: path.dirname(workerExe),
        env: createFriendInviteWatcherEnvironment(),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        detached: false
      }
    );
  } catch {
    state.lastError = 'unavailable';
    if (state.loopArmed) scheduleFriendInviteWatcherRestart(state);
    return false;
  }

  state.steamId = steamId;
  state.process = child;
  state.workerDir = path.dirname(workerExe);
  state.stopRequested = false;
  state.stdoutBuffer = '';
  state.startedAt = Date.now();
  state.restartDeferred = false;
  state.lastError = restart ? state.lastError : null;
  if (state.killTimer) {
    clearTimeout(state.killTimer);
    state.killTimer = null;
  }

  child.stdout.on('data', data => {
    if (state.process !== child) return;
    state.stdoutBuffer += data.toString();
    if (state.stdoutBuffer.length > FRIEND_INVITE_STDOUT_LIMIT) {
      // Keep a trailing window so a large pass JSON can still be parsed.
      state.stdoutBuffer = state.stdoutBuffer.slice(-Math.floor(FRIEND_INVITE_STDOUT_LIMIT / 2));
    }
    let newlineIndex;
    while ((newlineIndex = state.stdoutBuffer.indexOf('\n')) >= 0) {
      const line = state.stdoutBuffer.slice(0, newlineIndex).trim();
      state.stdoutBuffer = state.stdoutBuffer.slice(newlineIndex + 1);
      handleFriendInviteWatcherLine(state, line);
    }
  });
  child.stderr.on('data', () => {});
  child.on('error', () => {
    if (state.process !== child) return;
    state.process = null;
    state.startedAt = null;
    state.lastError = 'unavailable';
    if (state.loopArmed) scheduleFriendInviteWatcherRestart(state);
  });
  child.on('exit', () => {
    if (state.process !== child) return;
    const trailing = state.stdoutBuffer.trim();
    state.stdoutBuffer = '';
    if (trailing) handleFriendInviteWatcherLine(state, trailing);
    state.process = null;
    state.startedAt = null;
    if (state.killTimer) {
      clearTimeout(state.killTimer);
      state.killTimer = null;
    }
    // loopArmed false means the user/preference disabled watching. Any other exit should recover,
    // including stops that were only meant to recycle the shared worker process.
    if (state.loopArmed) {
      scheduleFriendInviteWatcherRestart(state);
    }
  });

  return true;
}

export function syncFriendInviteAutoAccept() {
  const state = ensureFriendInviteState();
  const steamPath = getSteamPath();
  const activeUser = getConnectedSteamUser(steamPath);
  const connectedSteamId = activeUser?.steamId ? String(activeUser.steamId) : '';

  // Status polls call sync every few seconds. A brief Steam registry miss must not tear down
  // the background watcher — that forced users to toggle auto-accept to check again.
  const steamId = connectedSteamId
    || (state.loopArmed && state.steamId ? String(state.steamId) : '');
  if (!steamId) {
    return false;
  }

  const enabled = getAccountProfilePreferences(steamId).autoAcceptFriendInvites === true;
  if (!enabled) {
    stopFriendInviteAutoAccept();
    if (connectedSteamId && state.steamId && state.steamId !== connectedSteamId) {
      state.steamId = connectedSteamId;
      state.lastRunAt = null;
      state.lastAccepted = 0;
      state.lastError = null;
    }
    return false;
  }

  const steamIdChanged = Boolean(
    connectedSteamId && state.steamId && state.steamId !== connectedSteamId
  );
  state.steamId = connectedSteamId || steamId;
  state.loopArmed = true;

  if (steamIdChanged && state.process) {
    requestFriendInviteWatcherStop(state);
    scheduleFriendInviteWatcherRestart(state);
    return true;
  }

  if (state.process && state.process.exitCode === null && !state.stopRequested) {
    // A Steam idle worker can temporarily hold the same client IPC while the
    // watcher is completing a pass. Do not recycle the watcher during idling;
    // repeated restarts are what make Windows show a persistent wait cursor.
    if (runtime.activeSessions.size === 0 && friendInviteWatcherIsStale(state)) {
      requestFriendInviteWatcherStop(state);
      scheduleFriendInviteWatcherRestart(state);
    }
    return true;
  }

  if (runtime.activeSessions.size > 0) {
    state.restartDeferred = true;
    return true;
  }

  return startFriendInviteWatcher(state.steamId);
}

export function stopFriendInviteAutoAccept() {
  const state = ensureFriendInviteState();
  state.loopArmed = false;
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
  if (state.restartTimer) {
    clearTimeout(state.restartTimer);
    state.restartTimer = null;
  }
  state.restartDeferred = false;
  requestFriendInviteWatcherStop(state);
}

export function setAutoAcceptFriendInvites(steamId, enabled) {
  const preferences = setAccountProfilePreferences(steamId, {
    autoAcceptFriendInvites: enabled === true
  });
  if (preferences.autoAcceptFriendInvites) {
    const state = ensureFriendInviteState();
    state.steamId = String(steamId);
    state.loopArmed = true;
    startFriendInviteWatcher(String(steamId));
  } else {
    const state = ensureFriendInviteState();
    if (state.steamId === String(steamId)) stopFriendInviteAutoAccept();
  }
  return preferences;
}

export function clearAutoAcceptedFriendsForAccount(steamId) {
  return clearRecentlyAcceptedFriends(steamId);
}

// Kept for tests / one-shot tooling; auto-accept uses the long-lived watcher instead.
export function requestAcceptFriendInvitesFromWorker(expectedSteamId) {
  return new Promise(resolve => {
    const workerExe = getPreparedWorkerExecutablePath(
      getWorkerDirectory(USER_DATA_DIRECTORY, 'friend-invites'),
      'friend-invites'
    );
    if (!workerExe) {
      return resolve(normalizeFriendInviteAcceptResult(null, expectedSteamId));
    }

    let child;
    try {
      child = spawn(workerExe, ['--accept-friend-invites', expectedSteamId], {
        cwd: path.dirname(workerExe),
        env: createSteamHelperEnvironment(),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        detached: false
      });
    } catch {
      return resolve(normalizeFriendInviteAcceptResult(null, expectedSteamId));
    }

    let settled = false;
    let stdout = '';
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(normalizeFriendInviteAcceptResult(result, expectedSteamId));
    };
    const timeout = setTimeout(() => {
      try { child.kill(); } catch {}
      finish(null);
    }, FRIEND_INVITE_ACCEPT_TIMEOUT_MS);

    child.stdout.on('data', data => {
      if (stdout.length + data.length > FRIEND_INVITE_STDOUT_LIMIT) {
        try { child.kill(); } catch {}
        finish(null);
        return;
      }
      stdout += data.toString();
    });
    child.stderr.on('data', () => {});
    child.on('error', () => finish(null));
    child.on('close', () => finish(readWorkerResultLine(stdout)));
  });
}
