import { APP_VERSION } from './config.js';
import { runtime } from './runtime.js';
import {
  fetchPublicSteamProfileAvatar,
  fetchPublicSteamProfileBackground,
  getActiveSteamProfileBackground,
  getActiveSteamProfileDecorations,
  isAllowedSteamAvatarUrl,
  isAllowedSteamProfileBackgroundUrl,
  isAllowedSteamProfileBackgroundVideoUrl
} from './steam-profile.js';
import { fetchSteamProfileItemsEquipped } from './steam-web-profile.js';

const PROFILE_WALLPAPER_MAX_BYTES = 12 * 1024 * 1024;
const PROFILE_WALLPAPER_ANIMATION_MAX_BYTES = 32 * 1024 * 1024;
const PROFILE_AVATAR_MAX_BYTES = 2 * 1024 * 1024;
const PROFILE_WALLPAPER_CACHE_MAX_BYTES = 48 * 1024 * 1024;
const PROFILE_WALLPAPER_CACHE_LIMIT = 5;
const PROFILE_WALLPAPER_TIMEOUT_MS = 8000;
const STEAM_PROFILE_ITEMS_REFRESH_INTERVAL_MS = 30_000;
const PROFILE_WALLPAPER_CONTENT_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const PROFILE_WALLPAPER_VIDEO_CONTENT_TYPES = new Set(['video/webm', 'video/mp4']);

export function getDefaultHeaderImage(appId) {
  return `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`;
}

export function getLaunchProfileBackground(steamPath, activeUser) {
  const steamId = String(activeUser?.steamId || '');
  if (!/^7656\d{13}$/.test(steamId)) return null;

  if (runtime.launchProfileBackgroundState?.steamId !== steamId) {
    const state = {
      steamId,
      background: getActiveSteamProfileBackground(steamPath, activeUser),
      request: null
    };
    runtime.launchProfileBackgroundState = state;
    state.request = fetchPublicSteamProfileBackground(steamId, {
      userAgent: `HollowRun/${APP_VERSION}`
    })
      .then(result => {
        if (runtime.launchProfileBackgroundState === state && result.resolved) {
          state.background = result.background;
        }
      })
      .catch(() => {});
  }

  return runtime.launchProfileBackgroundState.background;
}

export function getSteamProfileItemsState(activeUser) {
  const steamId = String(activeUser?.steamId || '');
  if (!/^7656\d{13}$/.test(steamId)) return null;

  if (runtime.steamProfileItemsState?.steamId !== steamId) {
    runtime.steamProfileItemsState = {
      steamId,
      resolved: false,
      decorations: null,
      request: null,
      lastAttemptAt: 0
    };
  }

  const state = runtime.steamProfileItemsState;
  const now = Date.now();
  if (
    !state.request
    && now - state.lastAttemptAt >= STEAM_PROFILE_ITEMS_REFRESH_INTERVAL_MS
  ) {
    state.lastAttemptAt = now;
    state.request = fetchSteamProfileItemsEquipped(steamId, {
      userAgent: `HollowRun/${APP_VERSION}`
    })
      .then(result => {
        if (runtime.steamProfileItemsState === state && result.resolved) {
          state.resolved = true;
          state.decorations = result.decorations;
        }
      })
      .catch(() => {})
      .finally(() => {
        if (runtime.steamProfileItemsState === state) state.request = null;
      });
  }

  return state;
}

export function getPublicSteamAvatarState(activeUser) {
  const steamId = String(activeUser?.steamId || '');
  if (!/^7656\d{13}$/.test(steamId)) return null;

  if (runtime.publicSteamAvatarState?.steamId !== steamId) {
    runtime.publicSteamAvatarState = {
      steamId,
      resolved: false,
      avatar: null,
      personaName: null,
      request: null,
      lastAttemptAt: 0
    };
  }

  const state = runtime.publicSteamAvatarState;
  const now = Date.now();
  if (
    !state.request
    && now - state.lastAttemptAt >= STEAM_PROFILE_ITEMS_REFRESH_INTERVAL_MS
  ) {
    state.lastAttemptAt = now;
    state.request = fetchPublicSteamProfileAvatar(steamId, {
      userAgent: `HollowRun/${APP_VERSION}`
    })
      .then(result => {
        if (runtime.publicSteamAvatarState === state && result.resolved) {
          state.resolved = true;
          state.avatar = result.avatar;
          state.personaName = result.personaName;
        }
      })
      .catch(() => {})
      .finally(() => {
        if (runtime.publicSteamAvatarState === state) state.request = null;
      });
  }

  return state;
}

export function mergeProfileDecoration(preferred, fallback) {
  if (!preferred) return fallback || null;
  if (
    preferred.animation
    || !fallback?.animation
    || preferred.assetPath.split('/')[1] !== fallback.assetPath.split('/')[1]
  ) {
    return preferred;
  }

  return Object.freeze({ ...preferred, animation: fallback.animation });
}

export function getLaunchProfileDecorations(steamPath, activeUser) {
  const localDecorations = getActiveSteamProfileDecorations(steamPath, activeUser);
  const steamProfileState = getSteamProfileItemsState(activeUser);
  const steamDecorations = steamProfileState?.resolved ? steamProfileState.decorations : null;
  const publicBackground = getLaunchProfileBackground(steamPath, activeUser);
  return {
    background: mergeProfileDecoration(
      steamDecorations?.background,
      mergeProfileDecoration(localDecorations?.background, publicBackground)
    ),
    miniBackground: mergeProfileDecoration(
      steamDecorations?.miniBackground,
      localDecorations?.miniBackground
    ),
    avatarFrame: steamDecorations?.avatarFrame || localDecorations?.avatarFrame || null
  };
}

export function getCachedProfileWallpaper(cacheKey) {
  const cached = runtime.profileWallpaperImageCache.get(cacheKey);
  if (!cached) return null;
  runtime.profileWallpaperImageCache.delete(cacheKey);
  runtime.profileWallpaperImageCache.set(cacheKey, cached);
  return cached;
}

export function cacheProfileWallpaper(cacheKey, image) {
  const previous = runtime.profileWallpaperImageCache.get(cacheKey);
  if (previous) runtime.profileWallpaperCacheBytes -= previous.data.length;
  runtime.profileWallpaperImageCache.delete(cacheKey);
  runtime.profileWallpaperImageCache.set(cacheKey, image);
  runtime.profileWallpaperCacheBytes += image.data.length;
  while (
    runtime.profileWallpaperImageCache.size > PROFILE_WALLPAPER_CACHE_LIMIT
    || runtime.profileWallpaperCacheBytes > PROFILE_WALLPAPER_CACHE_MAX_BYTES
  ) {
    const oldestKey = runtime.profileWallpaperImageCache.keys().next().value;
    const oldest = runtime.profileWallpaperImageCache.get(oldestKey);
    if (oldest) runtime.profileWallpaperCacheBytes -= oldest.data.length;
    runtime.profileWallpaperImageCache.delete(oldestKey);
  }
}

export async function readBoundedResponseBody(response, maximumBytes) {
  if (!response.body) return null;

  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of response.body) {
    const buffer = Buffer.from(chunk);
    totalBytes += buffer.length;
    if (totalBytes > maximumBytes) {
      try {
        await response.body.cancel();
      } catch {}
      return null;
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks, totalBytes);
}

export async function downloadProfileWallpaper(background) {
  if (!background || !isAllowedSteamProfileBackgroundUrl(background.remoteUrl)) return null;

  const cacheKey = `image:${background.revision}:${background.assetPath}`;
  const cached = getCachedProfileWallpaper(cacheKey);
  if (cached) return cached;
  if (runtime.profileWallpaperRequests.has(cacheKey)) return runtime.profileWallpaperRequests.get(cacheKey);

  const request = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), PROFILE_WALLPAPER_TIMEOUT_MS);
    try {
      const response = await fetch(background.remoteUrl, {
        redirect: 'error',
        headers: {
          Accept: 'image/avif,image/webp,image/png,image/jpeg,*/*;q=0.5',
          'User-Agent': `HollowRun/${APP_VERSION}`
        },
        signal: controller.signal
      });
      if (!response.ok || !isAllowedSteamProfileBackgroundUrl(response.url)) return null;

      const contentType = String(response.headers.get('content-type') || '')
        .split(';', 1)[0]
        .trim()
        .toLowerCase();
      if (!PROFILE_WALLPAPER_CONTENT_TYPES.has(contentType)) return null;

      const advertisedLength = Number(response.headers.get('content-length'));
      if (Number.isFinite(advertisedLength) && advertisedLength > PROFILE_WALLPAPER_MAX_BYTES) {
        return null;
      }

      const data = await readBoundedResponseBody(response, PROFILE_WALLPAPER_MAX_BYTES);
      if (!data?.length) return null;

      const image = Object.freeze({ data, contentType });
      cacheProfileWallpaper(cacheKey, image);
      return image;
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  })();

  runtime.profileWallpaperRequests.set(cacheKey, request);
  try {
    return await request;
  } finally {
    runtime.profileWallpaperRequests.delete(cacheKey);
  }
}

export async function downloadPublicSteamAvatar(avatar) {
  if (!avatar || !isAllowedSteamAvatarUrl(avatar.remoteUrl)) return null;

  const cacheKey = `avatar:${avatar.revision}`;
  const cached = getCachedProfileWallpaper(cacheKey);
  if (cached) return cached;
  if (runtime.profileWallpaperRequests.has(cacheKey)) return runtime.profileWallpaperRequests.get(cacheKey);

  const request = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), PROFILE_WALLPAPER_TIMEOUT_MS);
    try {
      const response = await fetch(avatar.remoteUrl, {
        redirect: 'error',
        headers: {
          Accept: 'image/jpeg',
          'User-Agent': `HollowRun/${APP_VERSION}`
        },
        signal: controller.signal
      });
      if (!response.ok || !isAllowedSteamAvatarUrl(response.url)) return null;

      const contentType = String(response.headers.get('content-type') || '')
        .split(';', 1)[0]
        .trim()
        .toLowerCase();
      if (contentType !== 'image/jpeg') return null;

      const advertisedLength = Number(response.headers.get('content-length'));
      if (Number.isFinite(advertisedLength) && advertisedLength > PROFILE_AVATAR_MAX_BYTES) {
        return null;
      }

      const data = await readBoundedResponseBody(response, PROFILE_AVATAR_MAX_BYTES);
      if (!data?.length) return null;

      const image = Object.freeze({ data, contentType });
      cacheProfileWallpaper(cacheKey, image);
      return image;
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  })();

  runtime.profileWallpaperRequests.set(cacheKey, request);
  try {
    return await request;
  } finally {
    runtime.profileWallpaperRequests.delete(cacheKey);
  }
}

export async function downloadProfileWallpaperAnimation(animation) {
  if (!animation || !isAllowedSteamProfileBackgroundVideoUrl(animation.remoteUrl)) return null;

  const cacheKey = `animation:${animation.revision}:${animation.assetPath}`;
  const cached = getCachedProfileWallpaper(cacheKey);
  if (cached) return cached;
  if (runtime.profileWallpaperRequests.has(cacheKey)) return runtime.profileWallpaperRequests.get(cacheKey);

  const request = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), PROFILE_WALLPAPER_TIMEOUT_MS);
    try {
      const response = await fetch(animation.remoteUrl, {
        redirect: 'error',
        headers: {
          Accept: 'video/webm,video/mp4;q=0.9,*/*;q=0.1',
          'User-Agent': `HollowRun/${APP_VERSION}`
        },
        signal: controller.signal
      });
      if (!response.ok || !isAllowedSteamProfileBackgroundVideoUrl(response.url)) return null;

      const contentType = String(response.headers.get('content-type') || '')
        .split(';', 1)[0]
        .trim()
        .toLowerCase();
      if (
        !PROFILE_WALLPAPER_VIDEO_CONTENT_TYPES.has(contentType)
        || contentType !== animation.contentType
      ) {
        return null;
      }

      const advertisedLength = Number(response.headers.get('content-length'));
      if (
        Number.isFinite(advertisedLength)
        && advertisedLength > PROFILE_WALLPAPER_ANIMATION_MAX_BYTES
      ) {
        return null;
      }

      const data = await readBoundedResponseBody(response, PROFILE_WALLPAPER_ANIMATION_MAX_BYTES);
      if (!data?.length) return null;

      const video = Object.freeze({ data, contentType });
      cacheProfileWallpaper(cacheKey, video);
      return video;
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  })();

  runtime.profileWallpaperRequests.set(cacheKey, request);
  try {
    return await request;
  } finally {
    runtime.profileWallpaperRequests.delete(cacheKey);
  }
}

export function sendBufferWithRange(req, res, asset) {
  const totalLength = asset.data.length;
  const requestedRange = String(req.get('range') || '').trim();
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', asset.contentType);

  if (!requestedRange) {
    res.setHeader('Content-Length', totalLength);
    res.send(asset.data);
    return;
  }

  const match = requestedRange.match(/^bytes=(\d*)-(\d*)$/i);
  if (!match || (!match[1] && !match[2])) {
    res.setHeader('Content-Range', `bytes */${totalLength}`);
    res.status(416).end();
    return;
  }

  let start;
  let end;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      res.setHeader('Content-Range', `bytes */${totalLength}`);
      res.status(416).end();
      return;
    }
    start = Math.max(0, totalLength - suffixLength);
    end = totalLength - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : totalLength - 1;
  }

  if (
    !Number.isSafeInteger(start)
    || !Number.isSafeInteger(end)
    || start < 0
    || start >= totalLength
    || end < start
  ) {
    res.setHeader('Content-Range', `bytes */${totalLength}`);
    res.status(416).end();
    return;
  }

  end = Math.min(end, totalLength - 1);
  const chunk = asset.data.subarray(start, end + 1);
  res.status(206);
  res.setHeader('Content-Range', `bytes ${start}-${end}/${totalLength}`);
  res.setHeader('Content-Length', chunk.length);
  res.end(chunk);
}
