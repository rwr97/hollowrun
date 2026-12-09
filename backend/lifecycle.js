import { IDLE_STOP_GRACE_MS } from './config.js';
import { stopFriendInviteAutoAccept } from './friend-invites.js';
import { isValidShortcutAppId, stopGhostShortcut } from './steam-ghost.js';
import { saveCache } from './game-info.js';
import { stopGhostHeartbeat, stopGhostLaunchWatch } from './ghost-presence.js';
import { stopIdleSession, waitForChildExit } from './workers.js';
import { runtime } from './runtime.js';

let httpServer = null;

export function scheduleShutdown() {
  if (runtime.shutdownScheduled) return;
  runtime.shutdownScheduled = true;
  setTimeout(() => {
    shutdown().catch(() => process.exit(1));
  }, 25);
}

export async function shutdown() {
  if (runtime.shutdownStarted) return;
  runtime.shutdownStarted = true;
  try {
    const ghostAppId = runtime.ghostPresenceRuntime.appId;
    const friendInviteProcess = runtime.friendInviteAutoAccept?.process || null;
    stopFriendInviteAutoAccept();
    stopGhostHeartbeat();
    stopGhostLaunchWatch({ clearRemote: true });
    runtime.ghostPresenceRuntime = { active: false, steamId: '', text: '', appId: null, hidden: false, startedAt: 0 };
    if (isValidShortcutAppId(ghostAppId) && runtime.ghostDebuggerState.ready) {
      stopGhostShortcut(ghostAppId).catch(() => {});
    }
    if (runtime.cacheSaveTimer) {
      clearTimeout(runtime.cacheSaveTimer);
      runtime.cacheSaveTimer = null;
      saveCache();
    }
    const sessions = Array.from(runtime.activeSessions.values());
    for (const session of sessions) stopIdleSession(session.appId, session);
    await Promise.all([
      ...sessions.map(session => waitForChildExit(
        session.process,
        IDLE_STOP_GRACE_MS + 750
      )),
      waitForChildExit(friendInviteProcess, IDLE_STOP_GRACE_MS + 750)
    ]);
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500);
  } catch {
    process.exit(1);
  }
}


export function attachLifecycle(server) {
  httpServer = server;
  process.once('SIGINT', () => {
    shutdown().catch(() => process.exit(1));
  });
  process.once('SIGTERM', () => {
    shutdown().catch(() => process.exit(1));
  });
}
