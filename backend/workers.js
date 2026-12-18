import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { randomBytes } from 'crypto';
import { MAX_IDLE_SESSIONS, normalizeGameName, parseIdleAppId } from './validation.js';
import { parseCardDropCountWorkerOutput, parseCardDropWorkerOutput } from './card-drops.js';
import { createIdleWorkerEnvironment, createSteamHelperEnvironment } from './worker-environment.js';
import {
  findWorkerExecutablePath,
  getCardDropWorkerDirectory,
  getAchievementWorkerDirectory,
  getIdleWorkerDirectory,
  getWorkerDirectory,
  prepareWorkerExecutablePath
} from './worker-path.js';
import {
  ACHIEVEMENT_ICON_STDOUT_LIMIT,
  ACHIEVEMENT_SUMMARY_STDOUT_LIMIT,
  ACHIEVEMENT_SUMMARY_TIMEOUT_MS,
  BACKEND_DIR,
  CARD_DROP_CACHE_MAX_AGE_MS,
  CARD_DROP_SCAN_TIMEOUT_MS,
  CARD_DROP_STDOUT_LIMIT,
  IDLE_HELPER_STDOUT_LIMIT,
  IDLE_STOP_GRACE_MS,
  IDLE_WORKER_STDOUT_LIMIT,
  USER_DATA_DIRECTORY
} from './config.js';
import { getDefaultHeaderImage } from './profile-media.js';
import { runtime } from './runtime.js';

// ===================================================================
// WORKER PROCESS MANAGEMENT
// ===================================================================
export function getWorkerExecutablePath() {
  return findWorkerExecutablePath(BACKEND_DIR);
}

export function getPreparedWorkerExecutablePath(workerDirectory, workerLabel) {
  const workerExe = getWorkerExecutablePath();
  if (!workerExe) return null;

  try {
    return prepareWorkerExecutablePath(workerExe, workerDirectory);
  } catch (error) {
    console.error(`[Worker ${workerLabel}] Failed to prepare isolated worker:`, error);
    return null;
  }
}

export function requestCardDropsFromWorker(expectedSteamId, onProgress = () => {}) {
  return new Promise(resolve => {
    const workerExe = getPreparedWorkerExecutablePath(
      getWorkerDirectory(USER_DATA_DIRECTORY, 'card-drop-scan'),
      'card-drop-scan'
    );
    if (!workerExe) return resolve({ success: false, reason: 'unavailable' });

    let child;
    try {
      child = spawn(workerExe, ['--scan-card-drops', expectedSteamId], {
        cwd: path.dirname(workerExe),
        env: createSteamHelperEnvironment(),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      });
    } catch {
      return resolve({ success: false, reason: 'unavailable' });
    }

    let settled = false;
    let stdout = '';
    let lineBuffer = '';
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(result);
    };
    const timeout = setTimeout(() => {
      child.kill();
      finish({ success: false, reason: 'unavailable' });
    }, CARD_DROP_SCAN_TIMEOUT_MS);

    child.stdout.on('data', data => {
      if (stdout.length + data.length > CARD_DROP_STDOUT_LIMIT) {
        child.kill();
        finish({ success: false, reason: 'unavailable' });
        return;
      }
      const chunk = data.toString();
      stdout += chunk;
      lineBuffer += chunk;
      let newlineIndex;
      while ((newlineIndex = lineBuffer.indexOf('\n')) >= 0) {
        const line = lineBuffer.slice(0, newlineIndex).trim();
        lineBuffer = lineBuffer.slice(newlineIndex + 1);
        const progress = parseCardDropWorkerOutput(line, expectedSteamId);
        if (progress?.success && progress.progress) {
          try { onProgress(progress); } catch {}
        }
      }
    });
    child.stderr.on('data', () => {});
    child.on('error', () => finish({ success: false, reason: 'unavailable' }));
    child.on('close', () => {
      finish(parseCardDropWorkerOutput(stdout, expectedSteamId)
        || { success: false, reason: 'unavailable' });
    });
  });
}

export async function requestCardDropCountFromWorker(expectedSteamId, appId) {
  const activeSession = runtime.activeSessions.get(appId);
  if (activeSession) {
    if (activeSession.status !== 'IDLING'
      || String(activeSession.steamId || '') !== String(expectedSteamId || '')) {
      return { success: false, reason: 'unavailable' };
    }

    const helperResult = await requestIdleHelper(appId, {
      op: 'card-drop-count',
      steamId: expectedSteamId,
      appId: String(appId)
    }, 30000);
    return parseCardDropCountWorkerOutput(
      helperResult ? `${JSON.stringify(helperResult)}\n` : '',
      expectedSteamId,
      appId
    ) || { success: false, reason: 'unavailable' };
  }

  return new Promise(resolve => {
    const workerExe = getPreparedWorkerExecutablePath(
      getCardDropWorkerDirectory(USER_DATA_DIRECTORY, appId),
      appId
    );
    if (!workerExe) return resolve({ success: false, reason: 'unavailable' });

    let child;
    try {
      child = spawn(workerExe, ['--check-card-drops', expectedSteamId, String(appId)], {
        cwd: path.dirname(workerExe),
        env: createSteamHelperEnvironment(),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      });
    } catch {
      return resolve({ success: false, reason: 'unavailable' });
    }

    let settled = false;
    let stdout = '';
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(result);
    };
    const timeout = setTimeout(() => {
      child.kill();
      finish({ success: false, reason: 'unavailable' });
    }, 30000);

    child.stdout.on('data', data => {
      if (stdout.length + data.length > 64 * 1024) {
        child.kill();
        finish({ success: false, reason: 'unavailable' });
        return;
      }
      stdout += data.toString();
    });
    child.stderr.on('data', () => {});
    child.on('error', () => finish({ success: false, reason: 'unavailable' }));
    child.on('close', () => {
      finish(parseCardDropCountWorkerOutput(stdout, expectedSteamId, appId)
        || { success: false, reason: 'unavailable' });
    });
  });
}

export function requestIdleHelper(appId, payload, timeoutMs) {
  const session = runtime.activeSessions.get(appId);
  if (!session || session.status !== 'IDLING' || session.stopRequested || !session.process?.stdin?.writable) {
    return Promise.resolve(null);
  }

  const requestId = randomBytes(8).toString('hex');
  return new Promise(resolve => {
    const timeout = setTimeout(() => {
      session.helperWaiters?.delete(requestId);
      resolve(null);
    }, timeoutMs);
    if (!session.helperWaiters) session.helperWaiters = new Map();
    session.helperWaiters.set(requestId, message => {
      clearTimeout(timeout);
      resolve(message);
    });
    try {
      session.process.stdin.write(`${JSON.stringify({ ...payload, requestId })}\n`);
    } catch {
      clearTimeout(timeout);
      session.helperWaiters.delete(requestId);
      resolve(null);
    }
  });
}

export function failIdleHelperWaiters(session) {
  if (!session?.helperWaiters) return;
  for (const waiter of session.helperWaiters.values()) waiter(null);
  session.helperWaiters.clear();
}

export function releaseSteamworksHelper(appId) {
  const next = (runtime.steamworksHelperCounts.get(appId) || 1) - 1;
  if (next <= 0) runtime.steamworksHelperCounts.delete(appId);
  else runtime.steamworksHelperCounts.set(appId, next);
}

export function beginSteamworksHelper(appId) {
  runtime.steamworksHelperCounts.set(appId, (runtime.steamworksHelperCounts.get(appId) || 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    releaseSteamworksHelper(appId);
  };
}

export function claimAchievementWorker(appId, idlePayload, timeoutMs) {
  if (runtime.activeSessions.has(appId) || runtime.idleStartLocks.has(appId)) {
    if (runtime.activeSessions.get(appId)?.status !== 'IDLING') {
      return { mode: 'done', result: Promise.resolve({ success: false, reason: 'unavailable' }) };
    }
    return {
      mode: 'done',
      result: requestIdleHelper(appId, idlePayload, timeoutMs)
    };
  }
  return { mode: 'spawn', release: beginSteamworksHelper(appId) };
}

export function normalizeAchievementSummary(result, expectedSteamId, appId) {
  const unlocked = Number(result?.unlocked);
  const total = Number(result?.total);
  if (result?.success !== true || result.steamId !== expectedSteamId || result.appId !== appId
    || !Number.isSafeInteger(unlocked) || !Number.isSafeInteger(total)
    || unlocked < 0 || total < unlocked) {
    return { success: false, reason: result?.reason || 'unavailable' };
  }
  const achievements = Array.isArray(result.achievements) ? result.achievements
    .slice(0, 5000)
    .flatMap(achievement => {
      const id = typeof achievement?.id === 'string' ? achievement.id.trim() : '';
      if (!id || id.length > 256) return [];
      return [{
        id,
        name: typeof achievement?.name === 'string' && achievement.name.trim()
          ? achievement.name.trim().slice(0, 300) : id,
        description: typeof achievement?.description === 'string'
          ? achievement.description.trim().slice(0, 600) : '',
        unlocked: achievement.unlocked === true
      }];
    }) : [];
  return { success: true, steamId: expectedSteamId, appId, unlocked, total, achievements };
}

export function normalizeAchievementUpdate(result, expectedSteamId, appId, achievementId, action) {
  if (result?.success === true && result.steamId === expectedSteamId && result.appId === appId
    && result.achievementId === achievementId && result.action === action) {
    return { success: true };
  }
  return { success: false, reason: 'unavailable' };
}

export function normalizeAchievementUpdateAll(result, expectedSteamId, appId, action) {
  if (result?.success === true && result.steamId === expectedSteamId
    && result.appId === appId && result.action === action) {
    return { success: true, changed: Number(result.changed) || 0 };
  }
  return { success: false, reason: 'unavailable' };
}

export function normalizeAchievementIcon(result, expectedSteamId, appId, achievementId) {
  if (result?.success !== true || result.steamId !== expectedSteamId || result.appId !== appId
    || result.achievementId !== achievementId || typeof result.image !== 'string') return null;
  const image = Buffer.from(result.image, 'base64');
  if (image.length < 54 || image.length > 128 * 1024 || image[0] !== 0x42 || image[1] !== 0x4d) return null;
  return image;
}

export function readWorkerResultLine(stdout) {
  const line = String(stdout || '').split(/\r?\n/).map(item => item.trim()).filter(Boolean).pop();
  try {
    return JSON.parse(line || '');
  } catch {
    return null;
  }
}

export function spawnAchievementWorker(appId, args, stdoutLimit, mapResult, release) {
  return new Promise(resolve => {
    let settled = false;
    let timeout;
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      release();
      resolve(result);
    };
    const workerExe = getPreparedWorkerExecutablePath(
      getAchievementWorkerDirectory(USER_DATA_DIRECTORY, appId),
      `achievement-${appId}`
    );
    if (!workerExe) return finish(mapResult(null));

    let child;
    try {
      child = spawn(workerExe, args, {
        cwd: path.dirname(workerExe),
        env: createSteamHelperEnvironment(),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      });
    } catch {
      return finish(mapResult(null));
    }

    let stdout = '';
    timeout = setTimeout(() => {
      try { child.kill(); } catch {}
      finish(mapResult(null));
    }, ACHIEVEMENT_SUMMARY_TIMEOUT_MS);
    child.stdout.on('data', data => {
      if (stdout.length + data.length > stdoutLimit) {
        try { child.kill(); } catch {}
        finish(mapResult(null));
        return;
      }
      stdout += data.toString();
    });
    child.stderr.on('data', () => {});
    child.on('error', () => finish(mapResult(null)));
    child.on('close', () => finish(mapResult(readWorkerResultLine(stdout))));
  });
}

export function requestAchievementSummaryFromWorker(expectedSteamId, appId) {
  const claim = claimAchievementWorker(
    appId,
    { op: 'achievement-summary', steamId: expectedSteamId },
    ACHIEVEMENT_SUMMARY_TIMEOUT_MS
  );
  const normalize = result => normalizeAchievementSummary(result, expectedSteamId, appId);
  if (claim.mode === 'done') return claim.result.then(normalize);
  return spawnAchievementWorker(
    appId,
    ['--achievement-summary', expectedSteamId, String(appId)],
    ACHIEVEMENT_SUMMARY_STDOUT_LIMIT,
    normalize,
    claim.release
  );
}

export function updateAchievementFromWorker(expectedSteamId, appId, achievementId, action) {
  const claim = claimAchievementWorker(
    appId,
    { op: 'set-achievement', steamId: expectedSteamId, achievementId, action },
    ACHIEVEMENT_SUMMARY_TIMEOUT_MS
  );
  const normalize = result => normalizeAchievementUpdate(result, expectedSteamId, appId, achievementId, action);
  if (claim.mode === 'done') return claim.result.then(normalize);
  return spawnAchievementWorker(
    appId,
    ['--set-achievement', expectedSteamId, String(appId), achievementId, action],
    ACHIEVEMENT_SUMMARY_STDOUT_LIMIT,
    normalize,
    claim.release
  );
}

export function updateAllAchievementsFromWorker(expectedSteamId, appId, action) {
  const claim = claimAchievementWorker(
    appId,
    { op: 'set-all-achievements', steamId: expectedSteamId, action },
    ACHIEVEMENT_SUMMARY_TIMEOUT_MS
  );
  const normalize = result => normalizeAchievementUpdateAll(result, expectedSteamId, appId, action);
  if (claim.mode === 'done') return claim.result.then(normalize);
  return spawnAchievementWorker(
    appId,
    ['--set-all-achievements', expectedSteamId, String(appId), action],
    ACHIEVEMENT_SUMMARY_STDOUT_LIMIT,
    normalize,
    claim.release
  );
}

export function requestAchievementIconFromWorker(expectedSteamId, appId, achievementId) {
  const claim = claimAchievementWorker(
    appId,
    { op: 'achievement-icon', steamId: expectedSteamId, achievementId },
    ACHIEVEMENT_SUMMARY_TIMEOUT_MS
  );
  const normalize = result => normalizeAchievementIcon(result, expectedSteamId, appId, achievementId);
  if (claim.mode === 'done') return claim.result.then(normalize);
  return spawnAchievementWorker(
    appId,
    ['--achievement-icon', expectedSteamId, String(appId), achievementId],
    ACHIEVEMENT_ICON_STDOUT_LIMIT,
    normalize,
    claim.release
  );
}

export async function getCardDropsForActiveAccount(steamId, force = false, onProgress = null) {
  const cached = runtime.cardDropCache.get(steamId);
  if (!force && cached && Date.now() - cached.cachedAt < CARD_DROP_CACHE_MAX_AGE_MS) {
    return cached.result;
  }
  const existingRequest = runtime.cardDropRequests.get(steamId);
  if (existingRequest) {
    if (typeof onProgress === 'function') existingRequest.listeners.add(onProgress);
    return existingRequest.promise;
  }

  // A full badge scan starts another Steam client process. Keep the cached
  // result while idle workers are active so queue refreshes do not compete
  // with the live workers (or the friend-invite watcher) for Steam IPC.
  if (runtime.activeSessions.size > 0) {
    if (cached?.result?.success) return cached.result;
    return { success: false, reason: 'deferred' };
  }

  const listeners = new Set();
  if (typeof onProgress === 'function') listeners.add(onProgress);
  const request = requestCardDropsFromWorker(steamId, progress => {
    for (const listener of listeners) {
      try { listener(progress); } catch {}
    }
  })
    .then(result => {
      if (result.success) {
        if (runtime.cardDropCache.size >= 4 && !runtime.cardDropCache.has(steamId)) runtime.cardDropCache.clear();
        runtime.cardDropCache.set(steamId, { cachedAt: Date.now(), result });
      }
      return result;
    })
    .finally(() => {
      if (runtime.cardDropRequests.get(steamId)?.promise === request) runtime.cardDropRequests.delete(steamId);
    });
  runtime.cardDropRequests.set(steamId, { promise: request, listeners });
  return request;
}

export function updateCachedCardDropCount(steamId, appId, dropsRemaining) {
  const cached = runtime.cardDropCache.get(steamId);
  if (!cached?.result?.success || !Array.isArray(cached.result.games)) return;

  const games = new Map(cached.result.games.map(game => [game.appId, game]));
  if (dropsRemaining > 0) {
    games.set(appId, { appId, dropsRemaining });
  } else {
    games.delete(appId);
  }
  runtime.cardDropCache.set(steamId, {
    ...cached,
    result: {
      ...cached.result,
      games: Array.from(games.values()).sort((left, right) => left.appId - right.appId)
    }
  });
}

export function startIdleSession(appId, gameName = '') {
  const normalizedAppId = parseIdleAppId(appId);
  if (normalizedAppId === null) {
    return Promise.resolve({ success: false, error: `AppID ${appId} cannot be started by HollowRun.` });
  }
  const pending = runtime.idleStartLocks.get(normalizedAppId);
  if (pending) return pending;

  const start = startIdleSessionUnlocked(normalizedAppId, gameName);
  runtime.idleStartLocks.set(normalizedAppId, start);
  start.finally(() => {
    if (runtime.idleStartLocks.get(normalizedAppId) === start) runtime.idleStartLocks.delete(normalizedAppId);
  });
  return start;
}

export function startIdleSessionUnlocked(appId, gameName = '') {
  return new Promise((resolve) => {
    if (runtime.activeSessions.has(appId)) {
      const existing = runtime.activeSessions.get(appId);
      return resolve({ success: true, message: 'Already idling', session: getSessionInfo(existing) });
    }
    if ((runtime.steamworksHelperCounts.get(appId) || 0) > 0) {
      return resolve({
        success: false,
        error: 'That game is busy with another Steam request. Try again in a moment.'
      });
    }
    if (runtime.activeSessions.size >= MAX_IDLE_SESSIONS) {
      return resolve({ success: false, error: `At most ${MAX_IDLE_SESSIONS} games can be idled at once.` });
    }

    const workerExe = getWorkerExecutablePath();
    if (!workerExe) {
      return resolve({ success: false, error: 'HollowRun worker files are missing. Rebuild HollowRun so the worker is published and packaged with the app.' });
    }

    const runtimeWorkerExe = getPreparedWorkerExecutablePath(
      getIdleWorkerDirectory(USER_DATA_DIRECTORY, appId),
      appId
    );
    if (!runtimeWorkerExe || !fs.existsSync(runtimeWorkerExe)) {
      return resolve({ success: false, error: 'Failed to prepare the Steam worker.' });
    }
    const workerDir = path.dirname(runtimeWorkerExe);

    let child;
    try {
      child = spawn(runtimeWorkerExe, [appId.toString()], {
        cwd: workerDir,
        env: createIdleWorkerEnvironment(appId),
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      });
    } catch (err) {
      return resolve({ success: false, error: `Failed to spawn process: ${err.message}` });
    }

    const sessionData = {
      appId, gameName: normalizeGameName(gameName, appId), process: child,
      startTime: Date.now(), personaName: '', steamId: '', status: 'STARTING', workerDir,
      helperWaiters: new Map(), stopRequested: false
    };
    runtime.activeSessions.set(appId, sessionData);

    let resolved = false;
    let stdoutBuffer = '';
    const finishStart = (result) => {
      if (resolved) return;
      resolved = true;
      clearTimeout(startupTimeout);
      resolve(result);
    };
    const startupTimeout = setTimeout(() => {
      stopIdleSession(appId, sessionData);
      finishStart({ success: false, error: 'Steam worker timed out while starting.' });
    }, 15000);

    const processWorkerMessage = (line) => {
      if (!line) return;
      try {
        const json = JSON.parse(line);
        if (json.type === 'helper') {
          const waiter = sessionData.helperWaiters.get(json.requestId);
          if (waiter) {
            sessionData.helperWaiters.delete(json.requestId);
            waiter(json);
          }
          return;
        }
        if (json.status === 'IDLING' && json.success) {
          sessionData.status = 'IDLING';
          sessionData.personaName = typeof json.personaName === 'string' ? json.personaName.slice(0, 100) : '';
          sessionData.steamId = typeof json.steamId === 'string' ? json.steamId.slice(0, 32) : '';
          finishStart({ success: true, session: getSessionInfo(sessionData) });
        } else if (json.success === false && sessionData.status !== 'IDLING') {
          stopIdleSession(appId, sessionData);
          finishStart({ success: false, error: json.error || 'Failed to initialize' });
        }
      } catch (e) {
        // Ignore non-JSON diagnostics from the worker.
      }
    };

    child.stdout.on('data', (data) => {
      stdoutBuffer += data.toString();
      const stdoutLimit = sessionData.status === 'IDLING'
        ? IDLE_HELPER_STDOUT_LIMIT
        : IDLE_WORKER_STDOUT_LIMIT;
      if (stdoutBuffer.length > stdoutLimit) {
        stdoutBuffer = '';
        if (sessionData.status === 'IDLING') {
          failIdleHelperWaiters(sessionData);
          return;
        }
        stopIdleSession(appId, sessionData);
        finishStart({ success: false, error: 'Steam worker returned too much startup data.' });
        return;
      }
      let newlineIndex;
      while ((newlineIndex = stdoutBuffer.indexOf('\n')) >= 0) {
        const line = stdoutBuffer.slice(0, newlineIndex).trim();
        stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
        processWorkerMessage(line);
      }
    });

    child.stderr.on('data', (data) => console.error(`[Worker ${appId}]:`, data.toString().slice(0, 2000)));
    child.once('error', (err) => {
      failIdleHelperWaiters(sessionData);
      if (sessionData.killTimer) clearTimeout(sessionData.killTimer);
      if (runtime.activeSessions.get(appId) === sessionData) runtime.activeSessions.delete(appId);
      finishStart({ success: false, error: `Worker process error: ${err.message}` });
    });
    child.on('exit', (code) => {
      processWorkerMessage(stdoutBuffer.trim());
      failIdleHelperWaiters(sessionData);
      if (sessionData.killTimer) clearTimeout(sessionData.killTimer);
      if (runtime.activeSessions.get(appId) === sessionData) runtime.activeSessions.delete(appId);
      finishStart({ success: false, error: `Worker exited with code ${code}` });
    });
  });
}

export function waitForChildExit(child, timeoutMs) {
  return new Promise(resolve => {
    if (!child || child.exitCode !== null) return resolve();
    const timer = setTimeout(() => resolve(), timeoutMs);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

export function requestIdleStop(session) {
  const child = session?.process;
  if (!child || child.exitCode !== null || session.stopRequested) return;
  session.stopRequested = true;
  const graceMs = IDLE_STOP_GRACE_MS;
  let signaled = false;
  try {
    if (session.workerDir) {
      fs.writeFileSync(path.join(session.workerDir, 'stop.request'), 'stop');
      signaled = true;
    }
  } catch {}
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
  session.killTimer = setTimeout(() => {
    try {
      if (child.exitCode === null) child.kill('SIGKILL');
    } catch {}
  }, graceMs);
}

export function stopIdleSession(appId, expectedSession = null) {
  if (!runtime.activeSessions.has(appId)) return { success: false, message: 'Not running' };
  const session = runtime.activeSessions.get(appId);
  if (expectedSession && session !== expectedSession) {
    return { success: false, message: 'Session already replaced' };
  }
  requestIdleStop(session);
  if (runtime.activeSessions.get(appId) === session) runtime.activeSessions.delete(appId);
  return { success: true, appId };
}

export function getSessionInfo(session) {
  return {
    appId: session.appId, gameName: session.gameName, status: session.status,
    startTime: new Date(session.startTime).toISOString(),
    elapsedSeconds: Math.floor((Date.now() - session.startTime) / 1000),
    personaName: session.personaName, steamId: session.steamId,
    headerImage: runtime.gameInfoCache[session.appId]?.headerImage || getDefaultHeaderImage(session.appId)
  };
}
