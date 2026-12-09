import { spawn } from 'child_process';
import path from 'path';
import {
  FRIEND_INVITE_ACCEPT_TIMEOUT_MS,
  FRIEND_INVITE_POLL_INTERVAL_MS,
  FRIEND_INVITE_POLL_MIN_INTERVAL_MS,
  FRIEND_INVITE_STDOUT_LIMIT,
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
      inFlight: null
    };
  }
  if (typeof runtime.friendInviteAutoAccept.loopArmed !== 'boolean') {
    runtime.friendInviteAutoAccept.loopArmed = false;
  }
  return runtime.friendInviteAutoAccept;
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
      // windowsHide avoids a console flash; background polls must stay silent in the UI.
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

async function runFriendInviteAcceptPass(force = false) {
  const state = ensureFriendInviteState();
  if (state.inFlight) return state.inFlight;

  const steamPath = getSteamPath();
  const activeUser = getConnectedSteamUser(steamPath);
  const steamId = activeUser?.steamId ? String(activeUser.steamId) : '';
  const preferences = getAccountProfilePreferences(steamId);
  if (!force && preferences.autoAcceptFriendInvites !== true) {
    return { success: true, skipped: true, accepted: 0 };
  }
  if (!steamId) {
    state.lastError = 'Steam is not connected.';
    return { success: false, reason: 'steam-client-unavailable' };
  }
  if (!getWorkerExecutablePath()) {
    state.lastError = 'HollowRun worker files are missing.';
    return { success: false, reason: 'unavailable' };
  }

  state.steamId = steamId;
  // Keep inFlight for overlap prevention, but do not advertise a busy/running UI state
  // for routine background checks (that caused wait cursors / "Checking..." flashes).
  state.inFlight = requestAcceptFriendInvitesFromWorker(steamId)
    .then(result => {
      state.lastRunAt = Date.now();
      if (result.success) {
        state.lastAccepted = result.accepted;
        state.lastError = null;
        if (result.acceptedFriends?.length) {
          try {
            recordRecentlyAcceptedFriends(steamId, result.acceptedFriends, state.lastRunAt);
          } catch {
            // Preference persistence failure should not block the accept pass.
          }
        }
      } else {
        state.lastError = result.reason || 'unavailable';
      }
      return result;
    })
    .finally(() => {
      state.inFlight = null;
    });

  return state.inFlight;
}

function friendInvitePollDelayMs() {
  const configured = Number(FRIEND_INVITE_POLL_INTERVAL_MS);
  if (!Number.isFinite(configured) || configured <= 0) {
    return FRIEND_INVITE_POLL_MIN_INTERVAL_MS;
  }
  return Math.max(FRIEND_INVITE_POLL_MIN_INTERVAL_MS, Math.floor(configured));
}

export function syncFriendInviteAutoAccept() {
  const state = ensureFriendInviteState();
  const steamPath = getSteamPath();
  const activeUser = getConnectedSteamUser(steamPath);
  const steamId = activeUser?.steamId ? String(activeUser.steamId) : '';
  const enabled = getAccountProfilePreferences(steamId).autoAcceptFriendInvites === true;

  if (!enabled || !steamId) {
    stopFriendInviteAutoAccept();
    if (state.steamId && state.steamId !== steamId) {
      state.steamId = steamId;
      state.lastRunAt = null;
      state.lastAccepted = 0;
      state.lastError = null;
    }
    return false;
  }

  state.steamId = steamId;
  if (state.loopArmed) return true;
  state.loopArmed = true;

  const scheduleNext = () => {
    if (!state.loopArmed) return;
    if (getAccountProfilePreferences(state.steamId).autoAcceptFriendInvites !== true) {
      stopFriendInviteAutoAccept();
      return;
    }
    state.timer = setTimeout(() => {
      state.timer = null;
      if (!state.loopArmed) return;
      Promise.resolve(runFriendInviteAcceptPass(false))
        .catch(() => {})
        .finally(() => {
          scheduleNext();
        });
    }, friendInvitePollDelayMs());
    if (typeof state.timer.unref === 'function') state.timer.unref();
  };

  // Run once immediately, then wait for completion + poll delay before the next pass.
  // Avoids setInterval(0) stacking that leaves a permanent busy/wait cursor.
  Promise.resolve(runFriendInviteAcceptPass(false))
    .catch(() => {})
    .finally(() => {
      scheduleNext();
    });
  return true;
}

export function stopFriendInviteAutoAccept() {
  const state = ensureFriendInviteState();
  state.loopArmed = false;
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
}

export function setAutoAcceptFriendInvites(steamId, enabled) {
  const preferences = setAccountProfilePreferences(steamId, {
    autoAcceptFriendInvites: enabled === true
  });
  if (preferences.autoAcceptFriendInvites) {
    syncFriendInviteAutoAccept();
    runFriendInviteAcceptPass(true).catch(() => {});
  } else {
    const state = ensureFriendInviteState();
    if (state.steamId === String(steamId)) stopFriendInviteAutoAccept();
  }
  return preferences;
}

export function clearAutoAcceptedFriendsForAccount(steamId) {
  return clearRecentlyAcceptedFriends(steamId);
}
