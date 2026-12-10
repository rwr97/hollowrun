import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { createHash } from 'crypto';
import { isPlaceholderGameName, isUsableGameAppId, normalizeGameName, parseAppId } from './validation.js';
import { createSteamHelperEnvironment } from './worker-environment.js';
import { getWorkerDirectory } from './worker-path.js';
import { USER_DATA_DIRECTORY } from './config.js';
import { hasFreshGameInfo, saveOwnershipCache } from './game-info.js';
import { getDefaultHeaderImage } from './profile-media.js';
import { getActiveSteamUser } from './steam-account.js';
import { getPreparedWorkerExecutablePath } from './workers.js';
import { runtime } from './runtime.js';

// ===================================================================
// PLAYTIME PARSER - localconfig.vdf
// ===================================================================
export function readSteamVdfText(filePath) {
  const buffer = fs.readFileSync(filePath);
  if (buffer.length === 0) return '';

  // Steam often writes userdata VDFs as UTF-16 LE (with or without BOM).
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.toString('utf16le', 2);
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.alloc(buffer.length - 2);
    for (let index = 2; index + 1 < buffer.length; index += 2) {
      swapped[index - 2] = buffer[index + 1];
      swapped[index - 1] = buffer[index];
    }
    return swapped.toString('utf16le');
  }
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.toString('utf8', 3);
  }

  const sampleLength = Math.min(buffer.length, 64);
  let nulCount = 0;
  for (let index = 1; index < sampleLength; index += 2) {
    if (buffer[index] === 0) nulCount += 1;
  }
  if (nulCount >= Math.floor(sampleLength / 4)) {
    return buffer.toString('utf16le');
  }

  return buffer.toString('utf8');
}

export function parsePlaytimeData(steamPath, accountId) {
  const playtimeMap = new Map(); // appId -> { playtimeMinutes, lastPlayed }
  const normalizedAccountId = String(accountId || '');
  if (!steamPath || !/^\d+$/.test(normalizedAccountId)) return playtimeMap;

  const configPath = path.join(steamPath, 'userdata', normalizedAccountId, 'config', 'localconfig.vdf');
  if (!fs.existsSync(configPath)) return playtimeMap;

  try {
    const content = readSteamVdfText(configPath);
    const lines = content.split(/\r?\n/);

    let currentAppId = null;
    let inAppsBlock = false;
    let braceDepth = 0;

    const ensureEntry = appId => {
      if (!playtimeMap.has(appId)) {
        playtimeMap.set(appId, { playtimeMinutes: 0, lastPlayed: 0 });
      }
      return playtimeMap.get(appId);
    };

    const openAppsBlock = () => {
      inAppsBlock = true;
      braceDepth = 1;
      currentAppId = null;
    };

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      // Steam may write `"apps" {` or `"730" {` on one line.
      if (!inAppsBlock) {
        if (/^"apps"$/i.test(line)) {
          inAppsBlock = true;
          braceDepth = 0;
          continue;
        }
        if (/^"apps"\s*\{$/i.test(line)) {
          openAppsBlock();
          continue;
        }
        continue;
      }

      if (braceDepth === 0) {
        if (line === '{') {
          braceDepth = 1;
          continue;
        }
        // A second apps opener without an opening brace means the first match was noise.
        if (/^"apps"$/i.test(line)) continue;
        if (/^"apps"\s*\{$/i.test(line)) {
          openAppsBlock();
          continue;
        }
        inAppsBlock = false;
        continue;
      }

      if (line === '{') {
        braceDepth += 1;
        continue;
      }
      if (line === '}') {
        braceDepth -= 1;
        if (braceDepth === 1) currentAppId = null;
        if (braceDepth <= 0) {
          inAppsBlock = false;
          braceDepth = 0;
          currentAppId = null;
        }
        continue;
      }

      if (braceDepth === 1) {
        const sameLineApp = line.match(/^"(\d+)"\s*\{$/);
        if (sameLineApp) {
          currentAppId = parseInt(sameLineApp[1], 10);
          ensureEntry(currentAppId);
          braceDepth = 2;
          continue;
        }

        const idMatch = line.match(/^"(\d+)"$/);
        if (idMatch) {
          currentAppId = parseInt(idMatch[1], 10);
          ensureEntry(currentAppId);
        }
        continue;
      }

      if (braceDepth === 2 && currentAppId != null) {
        const kvMatch = line.match(/^"([^"]+)"\s+"([^"]+)"$/);
        if (!kvMatch) continue;

        const key = kvMatch[1];
        const value = kvMatch[2];
        const entry = ensureEntry(currentAppId);
        if (key === 'Playtime' || key === 'playtime') {
          entry.playtimeMinutes = parseInt(value, 10) || 0;
        } else if (key === 'PlaytimeDisconnected') {
          entry.playtimeMinutes += parseInt(value, 10) || 0;
        } else if (key === 'LastPlayed' || key === 'lastplayed') {
          entry.lastPlayed = parseInt(value, 10) || 0;
        }
      }
    }
  } catch (e) {}

  return playtimeMap;
}

export function getCachedLibraryAppIds(steamPath, accountId) {
  const appIds = new Set();
  const normalizedAccountId = String(accountId || '');
  if (!steamPath || !/^\d+$/.test(normalizedAccountId)) return appIds;

  const cacheDir = path.join(steamPath, 'userdata', normalizedAccountId, 'config', 'librarycache');
  if (!fs.existsSync(cacheDir)) return appIds;

  try {
    for (const entry of fs.readdirSync(cacheDir, { withFileTypes: true })) {
      const match = entry.name.match(/^(\d+)(?:\.|_|$)/i);
      if (!match) continue;
      const appId = parseInt(match[1], 10);
      if (isLibraryCandidate(appId)) appIds.add(appId);
    }
  } catch (e) {}

  return appIds;
}

export function isLibraryCandidate(appId) {
  return isUsableGameAppId(appId);
}

export function getSteamLibraryArtworkAppIds(steamPath) {
  const appIds = new Set();
  if (!steamPath) return appIds;
  const artworkDirectory = path.join(steamPath, 'appcache', 'librarycache');
  if (!fs.existsSync(artworkDirectory)) return appIds;

  try {
    for (const entry of fs.readdirSync(artworkDirectory, { withFileTypes: true })) {
      const match = entry.name.match(/^(\d+)(?:$|[_.])/);
      if (!match) continue;
      const appId = Number(match[1]);
      if (isLibraryCandidate(appId)) appIds.add(appId);
    }
  } catch (e) {}
  return appIds;
}

const STEAM_APPINFO_V28_MAGIC = 0x07564428;
const STEAM_APPINFO_V29_MAGIC = 0x07564429;
const STEAM_APPINFO_RECORD_HEADER_SIZE = 68;

export function readNullTerminatedString(buffer, state, limit, wide = false) {
  const start = state.offset;
  let end = start;

  if (wide) {
    while (end + 1 < limit && (buffer[end] !== 0 || buffer[end + 1] !== 0)) end += 2;
    if (end + 1 >= limit) return null;
    state.offset = end + 2;
    return buffer.toString('utf16le', start, end);
  }

  end = buffer.indexOf(0, start);
  if (end < 0 || end >= limit) return null;
  state.offset = end + 1;
  return buffer.toString('utf8', start, end);
}

export function readSteamAppInfoKey(buffer, state, limit, keyTable) {
  if (keyTable) {
    if (state.offset + 4 > limit) return null;
    const index = buffer.readInt32LE(state.offset);
    state.offset += 4;
    return index >= 0 && index < keyTable.length ? keyTable[index] : null;
  }
  return readNullTerminatedString(buffer, state, limit);
}

export function findSteamAppNameInBinaryVdf(buffer, start, limit, keyTable, appId) {
  const state = { offset: start };
  const pathStack = [];

  while (state.offset < limit) {
    const valueType = buffer[state.offset++];
    if (valueType === 0x08 || valueType === 0x0b) {
      if (pathStack.length === 0) break;
      pathStack.pop();
      continue;
    }

    const key = readSteamAppInfoKey(buffer, state, limit, keyTable);
    if (key === null) return null;
    const normalizedKey = key.toLowerCase();

    if (valueType === 0x00) {
      pathStack.push(normalizedKey);
      continue;
    }

    let value = null;
    if (valueType === 0x01) {
      value = readNullTerminatedString(buffer, state, limit);
    } else if (valueType === 0x05) {
      value = readNullTerminatedString(buffer, state, limit, true);
    } else if ([0x02, 0x03, 0x04, 0x06].includes(valueType)) {
      state.offset += 4;
    } else if (valueType === 0x07 || valueType === 0x0a) {
      state.offset += 8;
    } else {
      return null;
    }

    if (state.offset > limit) return null;
    if ((valueType === 0x01 || valueType === 0x05) && value === null) return null;
    if (value === null) continue;
    if (
      pathStack.length >= 2
      && pathStack[0] === 'appinfo'
      && pathStack[pathStack.length - 1] === 'common'
      && normalizedKey === 'name'
    ) {
      const normalizedName = normalizeGameName(value, appId);
      return normalizedName === `AppID ${appId}` ? null : normalizedName;
    }
  }

  return null;
}

export function readSteamAppInfoKeyTable(buffer, tableOffset) {
  if (!Number.isSafeInteger(tableOffset) || tableOffset < 16 || tableOffset + 4 > buffer.length) return null;
  const keyCount = buffer.readInt32LE(tableOffset);
  if (keyCount < 0 || keyCount > 1000000) return null;

  const keys = [];
  const state = { offset: tableOffset + 4 };
  for (let index = 0; index < keyCount; index++) {
    const key = readNullTerminatedString(buffer, state, buffer.length);
    if (key === null) return null;
    keys.push(key);
  }
  return keys;
}

export function getSteamAppInfoNames(steamPath, requestedAppIds) {
  const requested = new Set([...requestedAppIds].filter(isLibraryCandidate));
  if (!steamPath || requested.size === 0) return new Map();

  const appInfoPath = path.join(steamPath, 'appcache', 'appinfo.vdf');
  try {
    const stats = fs.statSync(appInfoPath);
    const signature = `${stats.size}:${Math.trunc(stats.mtimeMs)}`;
    if (runtime.steamAppInfoCache.signature !== signature) {
      runtime.steamAppInfoCache = { signature, names: new Map(), scannedAppIds: new Set() };
    }

    const missingAppIds = new Set(
      [...requested].filter(appId => !runtime.steamAppInfoCache.scannedAppIds.has(appId))
    );
    if (missingAppIds.size === 0) return runtime.steamAppInfoCache.names;

    const buffer = fs.readFileSync(appInfoPath);
    if (buffer.length < 12) return runtime.steamAppInfoCache.names;

    const magic = buffer.readUInt32LE(0);
    const isV29 = magic === STEAM_APPINFO_V29_MAGIC;
    if (!isV29 && magic !== STEAM_APPINFO_V28_MAGIC) return runtime.steamAppInfoCache.names;

    const keyTableOffset = isV29 ? Number(buffer.readBigInt64LE(8)) : buffer.length;
    const keyTable = isV29 ? readSteamAppInfoKeyTable(buffer, keyTableOffset) : null;
    if (isV29 && !keyTable) return runtime.steamAppInfoCache.names;

    const recordsLimit = isV29 ? keyTableOffset : buffer.length;
    let offset = isV29 ? 16 : 8;
    while (offset + 8 <= recordsLimit && missingAppIds.size > 0) {
      const appId = buffer.readUInt32LE(offset);
      if (appId === 0) break;

      const entrySize = buffer.readUInt32LE(offset + 4);
      const recordEnd = offset + 8 + entrySize;
      if (entrySize < STEAM_APPINFO_RECORD_HEADER_SIZE - 8 || recordEnd > recordsLimit) break;

      if (missingAppIds.has(appId)) {
        const name = findSteamAppNameInBinaryVdf(
          buffer,
          offset + STEAM_APPINFO_RECORD_HEADER_SIZE,
          recordEnd,
          keyTable,
          appId
        );
        if (name) runtime.steamAppInfoCache.names.set(appId, name);
        runtime.steamAppInfoCache.scannedAppIds.add(appId);
        missingAppIds.delete(appId);
      }

      offset = recordEnd;
    }

    for (const appId of missingAppIds) runtime.steamAppInfoCache.scannedAppIds.add(appId);
  } catch (error) {
    // Store metadata remains available if Steam's local cache is unavailable.
  }

  return runtime.steamAppInfoCache.names;
}

export function getLocalSteamArtPath(steamPath, appId, kind) {
  if (!steamPath) return null;
  const artDirectory = path.join(steamPath, 'appcache', 'librarycache', String(appId));
  if (!fs.existsSync(artDirectory)) return null;

  try {
    const files = fs.readdirSync(artDirectory);
    const preferredFiles = kind === 'header'
      ? ['header.jpg', 'library_header.jpg', 'library_hero.jpg', 'library_600x900.jpg']
      : [];
    if (kind === 'icon') {
      const hashedIcon = files.find(file => /^[a-f0-9]{40}\.(?:jpg|png)$/i.test(file));
      if (hashedIcon) preferredFiles.push(hashedIcon);
      preferredFiles.push('icon.png', 'icon.jpg', 'logo.png');
    }

    for (const file of preferredFiles) {
      if (!files.includes(file)) continue;
      const candidate = path.join(artDirectory, file);
      if (fs.statSync(candidate).isFile()) return candidate;
    }
  } catch (e) {}
  return null;
}

export function parseVdfKV(content) {
  const result = {};
  const regex = /"([^"]+)"\s+"([^"]+)"/g;
  let match;
  while ((match = regex.exec(content)) !== null) {
    result[match[1]] = match[2];
  }
  return result;
}

export function getOwnershipFingerprint(steamPath, steamId, candidateIds) {
  const hash = createHash('sha256');
  hash.update(String(steamId));
  for (const appId of candidateIds) hash.update(`:${appId}`);

  try {
    const packageInfoPath = path.join(steamPath, 'appcache', 'packageinfo.vdf');
    const stats = fs.statSync(packageInfoPath);
    hash.update(`:${stats.size}:${Math.trunc(stats.mtimeMs)}`);
  } catch (e) {
    hash.update(':no-package-cache');
  }

  return hash.digest('hex');
}

export function requestOwnedAppIdsFromWorker(candidateIds, expectedSteamId) {
  return new Promise(resolve => {
    const workerExe = getPreparedWorkerExecutablePath(
      getWorkerDirectory(USER_DATA_DIRECTORY, 'owned-library'),
      'owned-library'
    );
    if (!workerExe) return resolve(null);

    let child;
    try {
      child = spawn(workerExe, ['--verify-library', expectedSteamId], {
        cwd: path.dirname(workerExe),
        env: createSteamHelperEnvironment(),
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      });
    } catch (e) {
      return resolve(null);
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
      finish(null);
    }, 15000);

    child.stdout.on('data', data => {
      if (stdout.length < 2 * 1024 * 1024) stdout += data.toString();
    });
    child.stderr.on('data', () => {});
    child.on('error', () => finish(null));
    child.on('close', () => {
      const lines = stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean).reverse();
      for (const line of lines) {
        try {
          const result = JSON.parse(line);
          if (!result?.success || result.steamId !== expectedSteamId || !Array.isArray(result.ownedAppIds)) continue;
          const candidates = new Set(candidateIds);
          const ownedAppIds = new Set(
            result.ownedAppIds
              .map(parseAppId)
              .filter(appId => appId !== null && candidates.has(appId) && isLibraryCandidate(appId))
          );
          return finish(ownedAppIds);
        } catch (e) {}
      }
      finish(null);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(candidateIds));
  });
}

export async function getVerifiedOwnedAppIds(
  steamPath,
  activeUser,
  candidateAppIds,
  { allowStale = false } = {}
) {
  const candidateIds = [...candidateAppIds].filter(isLibraryCandidate).sort((left, right) => left - right);
  if (candidateIds.length === 0) return new Set();

  const fingerprint = getOwnershipFingerprint(steamPath, activeUser.steamId, candidateIds);
  const cached = runtime.ownershipCache[activeUser.steamId];
  const candidates = new Set(candidateIds);
  const cachedAppIds = Array.isArray(cached?.appIds)
    ? new Set(cached.appIds.map(parseAppId).filter(appId => (
        appId !== null && candidates.has(appId) && isLibraryCandidate(appId)
      )))
    : null;
  if (cached?.fingerprint === fingerprint && Array.isArray(cached.appIds)) {
    return cachedAppIds;
  }

  if (runtime.ownershipVerification?.fingerprint === fingerprint) {
    return allowStale ? cachedAppIds : runtime.ownershipVerification.promise;
  }

  const verificationPromise = (async () => {
    const verified = await requestOwnedAppIdsFromWorker(candidateIds, activeUser.steamId);
    if (!verified) {
      return cachedAppIds;
    }

    runtime.ownershipCache[activeUser.steamId] = {
      fingerprint,
      verifiedAt: Date.now(),
      appIds: [...verified]
    };
    saveOwnershipCache();
    return verified;
  })();
  runtime.ownershipVerification = { fingerprint, promise: verificationPromise };
  verificationPromise.finally(() => {
    if (runtime.ownershipVerification?.promise === verificationPromise) runtime.ownershipVerification = null;
  }).catch(() => {});

  return allowStale ? cachedAppIds : verificationPromise;
}

// ===================================================================
// LIBRARY SCANNER - Active-account ownership + install and playtime data
// ===================================================================
export async function scanFullLibrary(steamPath, { allowStaleOwnership = false } = {}) {
  if (!steamPath) return [];

  const activeUser = getActiveSteamUser(steamPath);
  if (!activeUser?.accountId || !activeUser?.steamId) return [];

  const playtimeMap = parsePlaytimeData(steamPath, activeUser.accountId);
  const accountCacheAppIds = getCachedLibraryAppIds(steamPath, activeUser.accountId);
  const installedManifests = new Map();

  // Installed manifests add candidates and supply exact local names and paths.
  const libraryPaths = [path.join(steamPath, 'steamapps')];
  const libFoldersFile = path.join(steamPath, 'steamapps', 'libraryfolders.vdf');
  if (fs.existsSync(libFoldersFile)) {
    try {
      const content = fs.readFileSync(libFoldersFile, 'utf8');
      const matches = content.match(/"path"\s+"([^"]+)"/g);
      if (matches) {
        for (const m of matches) {
          const rawPath = m.replace(/"path"\s+"/, '').replace(/"$/, '').replace(/\\\\/g, '\\');
          const appsPath = path.join(rawPath, 'steamapps');
          if (fs.existsSync(appsPath) && !libraryPaths.includes(appsPath)) {
            libraryPaths.push(appsPath);
          }
        }
      }
    } catch (e) {}
  }

  for (const libPath of libraryPaths) {
    try {
      if (!fs.existsSync(libPath)) continue;
      for (const file of fs.readdirSync(libPath)) {
        if (file.startsWith('appmanifest_') && file.endsWith('.acf')) {
          try {
            const content = fs.readFileSync(path.join(libPath, file), 'utf8');
            const kv = parseVdfKV(content);
            if (kv.appid && kv.name) {
              const appId = parseInt(kv.appid, 10);
              if (isLibraryCandidate(appId) && kv.name !== 'Steamworks Common Redistributables') {
                installedManifests.set(appId, {
                  name: normalizeGameName(kv.name, appId),
                  installdir: kv.installdir || '',
                  sizeBytes: parseInt(kv.SizeOnDisk || '0', 10)
                });
              }
            }
          } catch (e) {}
        }
      }
    } catch (e) {}
  }

  // Steam's artwork cache contains unplayed and uninstalled library entries.
  // It can include stale or other-account data, so every candidate is verified
  // against the currently signed-in account before it reaches the UI.
  const candidateAppIds = new Set([
    ...getSteamLibraryArtworkAppIds(steamPath),
    ...accountCacheAppIds,
    ...playtimeMap.keys(),
    ...installedManifests.keys()
  ]);
  if (candidateAppIds.size === 0) return [];

  const verifiedAppIds = await getVerifiedOwnedAppIds(
    steamPath,
    activeUser,
    candidateAppIds,
    { allowStale: allowStaleOwnership }
  );
  // If the worker is unavailable, fail closed to the account-specific cache.
  // Play history and the global artwork cache are never ownership evidence.
  const ownedAppIds = verifiedAppIds ?? accountCacheAppIds;
  const localAppInfoNames = getSteamAppInfoNames(steamPath, ownedAppIds);
  const gamesMap = new Map();

  for (const appId of ownedAppIds) {
    if (!isLibraryCandidate(appId)) continue;
    const manifest = installedManifests.get(appId);
    const playtime = playtimeMap.get(appId) || { playtimeMinutes: 0, lastPlayed: 0 };
    const cachedInfo = runtime.gameInfoCache[appId];
    const manifestName = manifest?.name;
    const localAppInfoName = localAppInfoNames.get(appId);
    const cachedName = cachedInfo?.name;
    const hasHistory = playtime.playtimeMinutes > 0 || playtime.lastPlayed > 0;
    const name = [manifestName, localAppInfoName, cachedName]
      .find(candidate => !isPlaceholderGameName(candidate, appId)) || `Steam App ${appId}`;

    gamesMap.set(appId, {
      appid: appId,
      name,
      ...(manifest ? {
        installdir: manifest.installdir,
        sizeBytes: manifest.sizeBytes
      } : {}),
      installed: Boolean(manifest),
      source: manifest ? 'installed' : (hasHistory ? 'history' : 'library'),
      playtimeMinutes: playtime.playtimeMinutes,
      lastPlayed: playtime.lastPlayed,
      lastPlayedDate: playtime.lastPlayed > 0
        ? new Date(playtime.lastPlayed * 1000).toISOString()
        : null,
      headerImage: cachedInfo?.headerImage || getDefaultHeaderImage(appId),
      capsuleImage: cachedInfo?.capsuleImage || null,
      metadataReady: Boolean(
        !isPlaceholderGameName(manifestName, appId)
        || !isPlaceholderGameName(localAppInfoName, appId)
        || hasFreshGameInfo(cachedInfo)
      )
    });
  }

  return Array.from(gamesMap.values());
}
