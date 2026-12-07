import fs from 'fs';
import path from 'path';
import jsonStorage from '../json-storage.cjs';
import { normalizeCustomPresence } from './presence.js';
import {
  clearSteamLaunchWatcher,
  configureAndRunGhostShortcut,
  getShortcutGameId,
  isValidShortcutAppId,
  probeSteamGhostApi,
  readSteamLaunchActivity,
  stopGhostShortcut
} from './steam-ghost.js';
import { GHOST_CONFIG_FILE, GHOST_HEARTBEAT_FILE, GHOST_RUNTIME_DIRECTORY } from './config.js';
import { getWorkerExecutablePath } from './workers.js';
import { runtime } from './runtime.js';

const { writeJsonAtomically } = jsonStorage;

export function loadGhostConfig() {
  try {
    const parsed = JSON.parse(fs.readFileSync(GHOST_CONFIG_FILE, 'utf8'));
    const shortcuts = {};
    if (parsed?.shortcuts && typeof parsed.shortcuts === 'object') {
      for (const [steamId, entry] of Object.entries(parsed.shortcuts)) {
        if (!/^7656\d{13}$/.test(steamId) || !entry || typeof entry !== 'object') continue;
        shortcuts[steamId] = {
          appId: isValidShortcutAppId(entry.appId) ? Number(entry.appId) : null,
          text: normalizeCustomPresence(entry.text) || ''
        };
      }
    }
    return {
      version: 1,
      enabled: parsed?.enabled === true,
      markerOwned: parsed?.markerOwned === true,
      shortcuts
    };
  } catch {
    return { version: 1, enabled: false, markerOwned: false, shortcuts: {} };
  }
}

export function saveGhostConfig() {
  try {
    writeJsonAtomically(GHOST_CONFIG_FILE, runtime.ghostConfig);
    return true;
  } catch {
    return false;
  }
}

export function getSteamDebugMarkerPath(steamPath) {
  return steamPath ? path.join(steamPath, '.cef-enable-remote-debugging') : null;
}

export function getGhostShortcutEntry(steamId) {
  if (!/^7656\d{13}$/.test(String(steamId || ''))) return { appId: null, text: '' };
  const entry = runtime.ghostConfig.shortcuts[steamId];
  return {
    appId: isValidShortcutAppId(entry?.appId) ? Number(entry.appId) : null,
    text: normalizeCustomPresence(entry?.text) || ''
  };
}

export function updateGhostShortcutEntry(steamId, values) {
  const current = getGhostShortcutEntry(steamId);
  runtime.ghostConfig.shortcuts[steamId] = {
    appId: isValidShortcutAppId(values?.appId) ? Number(values.appId) : current.appId,
    text: values?.text === undefined ? current.text : (normalizeCustomPresence(values.text) || '')
  };
  return saveGhostConfig();
}

export function refreshGhostDebuggerState(force = false) {
  if (!runtime.ghostConfig.enabled) return Promise.resolve(false);
  if (!force && Date.now() - runtime.ghostDebuggerState.checkedAt < 5000) {
    return Promise.resolve(runtime.ghostDebuggerState.ready);
  }
  if (runtime.ghostDebuggerState.request) return runtime.ghostDebuggerState.request;

  runtime.ghostDebuggerState.request = probeSteamGhostApi()
    .then(result => {
      runtime.ghostDebuggerState.ready = result.ready === true;
      runtime.ghostDebuggerState.checkedAt = Date.now();
      return runtime.ghostDebuggerState.ready;
    })
    .catch(() => {
      runtime.ghostDebuggerState.ready = false;
      runtime.ghostDebuggerState.checkedAt = Date.now();
      return false;
    })
    .finally(() => {
      runtime.ghostDebuggerState.request = null;
    });
  return runtime.ghostDebuggerState.request;
}

export function touchGhostHeartbeat() {
  try {
    fs.mkdirSync(GHOST_RUNTIME_DIRECTORY, { recursive: true });
    const now = new Date();
    if (fs.existsSync(GHOST_HEARTBEAT_FILE)) {
      fs.utimesSync(GHOST_HEARTBEAT_FILE, now, now);
    } else {
      fs.writeFileSync(GHOST_HEARTBEAT_FILE, `${process.pid}\n`, 'utf8');
    }
    return true;
  } catch {
    return false;
  }
}

export function startGhostHeartbeat() {
  if (!touchGhostHeartbeat()) return false;
  if (!runtime.ghostHeartbeatTimer) {
    runtime.ghostHeartbeatTimer = setInterval(() => {
      if (!touchGhostHeartbeat()) stopGhostHeartbeat();
    }, 5000);
    runtime.ghostHeartbeatTimer.unref();
  }
  return true;
}

export function stopGhostHeartbeat() {
  if (runtime.ghostHeartbeatTimer) {
    clearInterval(runtime.ghostHeartbeatTimer);
    runtime.ghostHeartbeatTimer = null;
  }
  try {
    if (fs.existsSync(GHOST_HEARTBEAT_FILE)) fs.unlinkSync(GHOST_HEARTBEAT_FILE);
  } catch {}
}

export function getGhostLaunchOptions() {
  return `--presence-ghost "${GHOST_HEARTBEAT_FILE}"`;
}

export function stopGhostLaunchWatch({ clearRemote = false } = {}) {
  if (runtime.ghostLaunchWatchTimer) {
    clearInterval(runtime.ghostLaunchWatchTimer);
    runtime.ghostLaunchWatchTimer = null;
  }
  runtime.ghostLaunchRevision = 0;
  if (clearRemote && runtime.ghostDebuggerState.ready) {
    clearSteamLaunchWatcher().catch(() => {});
  }
}

export async function pollGhostLaunchActivity() {
  if (!runtime.ghostPresenceRuntime.active || runtime.ghostLaunchWatchInFlight) return;
  runtime.ghostLaunchWatchInFlight = true;
  try {
    const activity = await readSteamLaunchActivity();
    if (!runtime.ghostPresenceRuntime.active) return;
    if (!activity.supported) {
      stopGhostLaunchWatch();
      return;
    }

    const changed = activity.revision !== runtime.ghostLaunchRevision;
    runtime.ghostLaunchRevision = activity.revision;
    const ghostGameId = getShortcutGameId(runtime.ghostPresenceRuntime.appId);
    if (
      changed
      && activity.lastGameId
      && activity.lastGameId !== ghostGameId
      && activity.lastAt > runtime.ghostPresenceRuntime.startedAt
    ) {
      scheduleGhostReassert(500);
    }
  } catch {
    // A later poll can recover if Steam's UI is temporarily unavailable.
  } finally {
    runtime.ghostLaunchWatchInFlight = false;
  }
}

export async function startGhostLaunchWatch() {
  const activity = await readSteamLaunchActivity();
  if (!runtime.ghostPresenceRuntime.active || !activity.supported) return;
  runtime.ghostLaunchRevision = activity.revision;
  if (!runtime.ghostLaunchWatchTimer) {
    runtime.ghostLaunchWatchTimer = setInterval(pollGhostLaunchActivity, 1000);
    runtime.ghostLaunchWatchTimer.unref();
  }
}

export function getGhostStatus(steamPath, activeUser) {
  if (runtime.ghostConfig.enabled && Date.now() - runtime.ghostDebuggerState.checkedAt >= 5000) {
    refreshGhostDebuggerState().catch(() => {});
  }

  const steamId = activeUser?.steamId || '';
  if (runtime.ghostPresenceRuntime.active && runtime.ghostPresenceRuntime.steamId !== steamId) {
    const staleAppId = runtime.ghostPresenceRuntime.appId;
    stopGhostHeartbeat();
    stopGhostLaunchWatch({ clearRemote: true });
    runtime.ghostPresenceRuntime = { active: false, steamId: '', text: '', appId: null, hidden: false, startedAt: 0 };
    if (isValidShortcutAppId(staleAppId) && runtime.ghostDebuggerState.ready) {
      stopGhostShortcut(staleAppId).catch(() => {});
    }
  }
  const entry = getGhostShortcutEntry(steamId);
  const workerAvailable = Boolean(getWorkerExecutablePath());
  const markerPath = getSteamDebugMarkerPath(steamPath);
  const debugMarkerInstalled = Boolean(markerPath && fs.existsSync(markerPath));
  const active = runtime.ghostPresenceRuntime.active && runtime.ghostPresenceRuntime.steamId === steamId;

  return {
    text: active ? runtime.ghostPresenceRuntime.text : entry.text,
    active,
    canApply: Boolean(activeUser && runtime.ghostConfig.enabled && runtime.ghostDebuggerState.ready && workerAvailable),
    appliedSessions: active ? 1 : 0,
    optedIn: runtime.ghostConfig.enabled,
    debuggerReady: runtime.ghostDebuggerState.ready,
    debugMarkerInstalled,
    restartRequired: runtime.ghostConfig.enabled && debugMarkerInstalled && !runtime.ghostDebuggerState.ready,
    setupRequired: runtime.ghostConfig.enabled && !debugMarkerInstalled && !runtime.ghostDebuggerState.ready,
    configured: Boolean(entry.appId),
    hidden: active ? runtime.ghostPresenceRuntime.hidden : Boolean(entry.appId),
    workerAvailable
  };
}

export async function runGhostPresence(steamId, text) {
  const workerExe = getWorkerExecutablePath();
  if (!workerExe) throw new Error('HollowRun worker files are missing.');
  if (!startGhostHeartbeat()) throw new Error('HollowRun could not create the ghost heartbeat.');

  const entry = getGhostShortcutEntry(steamId);
  let result;
  try {
    result = await configureAndRunGhostShortcut({
      appId: entry.appId,
      name: text,
      executablePath: workerExe,
      startDirectory: path.dirname(workerExe),
      launchOptions: getGhostLaunchOptions(),
      restart: runtime.ghostPresenceRuntime.active && runtime.ghostPresenceRuntime.steamId === steamId
    });
  } catch (error) {
    stopGhostHeartbeat();
    stopGhostLaunchWatch({ clearRemote: true });
    runtime.ghostPresenceRuntime = { active: false, steamId: '', text: '', appId: null, hidden: false, startedAt: 0 };
    throw error;
  }

  if (isValidShortcutAppId(result?.appId)) {
    if (!updateGhostShortcutEntry(steamId, { appId: result.appId, text })) {
      stopGhostHeartbeat();
      try { await stopGhostShortcut(result.appId); } catch {}
      throw new Error('HollowRun could not save the ghost shortcut settings.');
    }
  }
  if (!result?.success || !result.hidden || !isValidShortcutAppId(result.appId)) {
    stopGhostHeartbeat();
    stopGhostLaunchWatch({ clearRemote: true });
    runtime.ghostPresenceRuntime = { active: false, steamId: '', text: '', appId: null, hidden: false, startedAt: 0 };
    throw new Error(result?.error || 'Steam did not start the hidden ghost shortcut.');
  }

  runtime.ghostPresenceRuntime = {
    active: true,
    steamId,
    text,
    appId: Number(result.appId),
    hidden: true,
    startedAt: Date.now()
  };
  startGhostLaunchWatch().catch(() => {});
  return runtime.ghostPresenceRuntime;
}

export function scheduleGhostReassert(delayMs = 1200) {
  if (!runtime.ghostPresenceRuntime.active) return;
  if (runtime.ghostReassertTimer) clearTimeout(runtime.ghostReassertTimer);
  runtime.ghostReassertTimer = setTimeout(() => {
    runtime.ghostReassertTimer = null;
    const { steamId, text } = runtime.ghostPresenceRuntime;
    if (!runtime.ghostPresenceRuntime.active || !steamId || !text) return;
    runGhostPresence(steamId, text).catch(() => {
      stopGhostHeartbeat();
      stopGhostLaunchWatch({ clearRemote: true });
      runtime.ghostPresenceRuntime = { active: false, steamId: '', text: '', appId: null, hidden: false, startedAt: 0 };
    });
  }, delayMs);
  runtime.ghostReassertTimer.unref();
}

export async function stopGhostPresence({ remove = false, appId: requestedAppId = null } = {}) {
  if (runtime.ghostReassertTimer) {
    clearTimeout(runtime.ghostReassertTimer);
    runtime.ghostReassertTimer = null;
  }
  stopGhostHeartbeat();
  stopGhostLaunchWatch({ clearRemote: true });
  const appId = isValidShortcutAppId(requestedAppId)
    ? Number(requestedAppId)
    : runtime.ghostPresenceRuntime.appId;
  runtime.ghostPresenceRuntime = { active: false, steamId: '', text: '', appId: null, hidden: false, startedAt: 0 };
  if (!isValidShortcutAppId(appId) || !runtime.ghostDebuggerState.ready) return false;
  try {
    const result = await stopGhostShortcut(appId, { remove });
    return result?.success === true;
  } catch {
    return false;
  }
}
