import fs from 'fs';
import { isPlaceholderGameName, normalizeGameName } from './validation.js';
import jsonStorage from '../json-storage.cjs';
import {
  CACHE_FILE,
  CACHE_MAX_AGE_MS,
  GAME_INFO_CACHE_VERSION,
  LEGACY_CACHE_FILE,
  MAX_METADATA_REQUESTS,
  OWNERSHIP_CACHE_FILE
} from './config.js';
import { fetchJson } from './fetch-json.js';
import { getDefaultHeaderImage } from './profile-media.js';
import { runtime } from './runtime.js';

const { writeJsonAtomically } = jsonStorage;

export function hasFreshGameInfo(info) {
  const cachedAt = Number(info?._cachedAt);
  return info?._cacheVersion === GAME_INFO_CACHE_VERSION
    && !isPlaceholderGameName(info?.name, info?.appid)
    && Number.isFinite(cachedAt)
    && (Date.now() - cachedAt) < CACHE_MAX_AGE_MS;
}

export function loadCache() {
  runtime.gameInfoCache = {};
  for (const cacheFile of new Set([LEGACY_CACHE_FILE, CACHE_FILE])) {
    try {
      if (!fs.existsSync(cacheFile)) continue;
      const parsed = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        runtime.gameInfoCache = { ...runtime.gameInfoCache, ...parsed };
      }
    } catch (e) {}
  }

  try {
    if (fs.existsSync(OWNERSHIP_CACHE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(OWNERSHIP_CACHE_FILE, 'utf8'));
      runtime.ownershipCache = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    }
  } catch (e) {
    runtime.ownershipCache = {};
  }
}

export function saveCache() {
  try {
    writeJsonAtomically(CACHE_FILE, runtime.gameInfoCache);
  } catch (e) {}
}

export function saveOwnershipCache() {
  try {
    writeJsonAtomically(OWNERSHIP_CACHE_FILE, runtime.ownershipCache);
  } catch (e) {}
}

export function scheduleCacheSave() {
  if (runtime.cacheSaveTimer) clearTimeout(runtime.cacheSaveTimer);
  runtime.cacheSaveTimer = setTimeout(() => {
    runtime.cacheSaveTimer = null;
    saveCache();
  }, 250);
  runtime.cacheSaveTimer.unref?.();
}

export function acquireMetadataSlot() {
  if (runtime.activeMetadataRequests < MAX_METADATA_REQUESTS) {
    runtime.activeMetadataRequests++;
    return Promise.resolve();
  }
  return new Promise(resolve => runtime.metadataWaiters.push(resolve));
}

export function releaseMetadataSlot() {
  const next = runtime.metadataWaiters.shift();
  if (next) {
    next();
  } else {
    runtime.activeMetadataRequests--;
  }
}

// Fetch lightweight game details from Steam, globally bounded and deduplicated.
export async function fetchSteamGameInfo(appId) {
  const cached = runtime.gameInfoCache[appId];
  if (hasFreshGameInfo(cached)) return cached;
  if (runtime.gameInfoRequests.has(appId)) return runtime.gameInfoRequests.get(appId);

  const request = (async () => {
    await acquireMetadataSlot();
    try {
      const url = `https://store.steampowered.com/api/appdetails?appids=${appId}&l=english&filters=basic`;
      const data = await fetchJson(url, 8000);
      if (!data) return runtime.gameInfoCache[appId] || cached || null;
      const entry = data[String(appId)];

      if (!entry || !entry.success || !entry.data) return runtime.gameInfoCache[appId] || cached || null;

      const d = entry.data;
      const previous = runtime.gameInfoCache[appId] || cached || {};
      const info = {
        ...previous,
        appid: appId,
        name: normalizeGameName(d.name, appId),
        type: d.type || previous.type || 'unknown',
        shortDescription: d.short_description || previous.shortDescription || '',
        developers: d.developers || previous.developers || [],
        publishers: d.publishers || previous.publishers || [],
        isFree: d.is_free ?? previous.isFree ?? false,
        headerImage: d.header_image || previous.headerImage || getDefaultHeaderImage(appId),
        capsuleImage: d.capsule_image || previous.capsuleImage || null,
        _cacheVersion: GAME_INFO_CACHE_VERSION,
        _cachedAt: Date.now()
      };

      runtime.gameInfoCache[appId] = info;
      scheduleCacheSave();
      return info;
    } catch (e) {
      return runtime.gameInfoCache[appId] || cached || null;
    } finally {
      releaseMetadataSlot();
    }
  })();

  runtime.gameInfoRequests.set(appId, request);
  try {
    return await request;
  } finally {
    if (runtime.gameInfoRequests.get(appId) === request) runtime.gameInfoRequests.delete(appId);
  }
}

// Fetch batches concurrently while the global limiter controls total Steam traffic.
export async function batchFetchGameInfo(appIds) {
  const results = {};
  await Promise.all(appIds.map(async id => {
    const info = await fetchSteamGameInfo(id);
    if (info) results[id] = info;
  }));

  return results;
}
