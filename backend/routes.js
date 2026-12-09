import fs from 'fs';
import { MAX_IDLE_SESSIONS, isUsableGameAppId, normalizeGameName, parseAppId, parseIdleAppId } from './validation.js';
import { normalizeCustomPresence } from './presence.js';
import { ACHIEVEMENT_ICON_CACHE_MAX_AGE_MS, APP_VERSION } from './config.js';
import { fetchJson } from './fetch-json.js';
import {
  downloadProfileWallpaper,
  downloadProfileWallpaperAnimation,
  downloadPublicSteamAvatar,
  getDefaultHeaderImage,
  getLaunchProfileDecorations,
  getPublicSteamAvatarState,
  sendBufferWithRange
} from './profile-media.js';
import { batchFetchGameInfo, fetchSteamGameInfo, hasFreshGameInfo } from './game-info.js';
import { getConnectedSteamUser, getSteamPath } from './steam-account.js';
import { getLocalSteamArtPath, scanFullLibrary } from './steam-library.js';
import {
  getGhostShortcutEntry,
  getGhostStatus,
  getSteamDebugMarkerPath,
  refreshGhostDebuggerState,
  runGhostPresence,
  saveGhostConfig,
  scheduleGhostReassert,
  stopGhostPresence,
  updateGhostShortcutEntry
} from './ghost-presence.js';
import {
  clearAutoAcceptedFriendsForAccount,
  setAutoAcceptFriendInvites,
  syncFriendInviteAutoAccept
} from './friend-invites.js';
import { getPublicAccountProfilePreferences } from './profile-preferences.js';
import {
  getCardDropsForActiveAccount,
  getSessionInfo,
  getWorkerExecutablePath,
  requestAchievementIconFromWorker,
  requestAchievementSummaryFromWorker,
  requestCardDropCountFromWorker,
  startIdleSession,
  stopIdleSession,
  updateAchievementFromWorker,
  updateAllAchievementsFromWorker,
  updateCachedCardDropCount
} from './workers.js';
import { scheduleShutdown } from './lifecycle.js';
import { runtime } from './runtime.js';

export function registerRoutes(app) {
  // ===================================================================
  // API ENDPOINTS
  // ===================================================================

  app.get('/api/health', (req, res) => {
    res.json({ success: true, appVersion: APP_VERSION });
  });

  // Status
  app.get('/api/status', (req, res) => {
    const steamPath = getSteamPath();
    const activeUser = getConnectedSteamUser(steamPath);
    const avatarState = getPublicSteamAvatarState(activeUser);
    const avatar = avatarState?.resolved ? avatarState.avatar : null;
    const personaName = avatarState?.resolved && avatarState.personaName
      ? avatarState.personaName
      : activeUser?.personaName;
    const profileDecorations = getLaunchProfileDecorations(steamPath, activeUser);
    const profileBackground = profileDecorations.background;
    const profileWallpaperUrl = activeUser && profileBackground
      ? `/api/steam-profile-background/${activeUser.steamId}?v=${profileBackground.revision}`
      : null;
    const profileWallpaperVideoUrl = activeUser && profileBackground?.animation
      ? `/api/steam-profile-background/${activeUser.steamId}/animation?v=${profileBackground.animation.revision}`
      : null;
    const miniProfileBackground = profileDecorations.miniBackground;
    const miniProfileBackgroundUrl = activeUser && miniProfileBackground
      ? `/api/steam-profile-decoration/${activeUser.steamId}/mini-background?v=${miniProfileBackground.revision}`
      : null;
    const miniProfileBackgroundVideoUrl = activeUser && miniProfileBackground?.animation
      ? `/api/steam-profile-decoration/${activeUser.steamId}/mini-background/animation?v=${miniProfileBackground.animation.revision}`
      : null;
    const avatarFrameUrl = activeUser && profileDecorations.avatarFrame
      ? `/api/steam-profile-decoration/${activeUser.steamId}/avatar-frame?v=${profileDecorations.avatarFrame.revision}`
      : null;
    const customPresence = getGhostStatus(steamPath, activeUser);
    res.json({
      success: true,
      appVersion: APP_VERSION,
      steamInstalled: !!steamPath,
      steamClientConnected: !!activeUser,
      maxIdleSessions: MAX_IDLE_SESSIONS,
      activeUser: activeUser
        ? {
            personaName,
            steamId: activeUser.steamId,
            avatarUrl: avatar
              ? `/api/steam-avatar/${activeUser.steamId}?v=${avatar.revision}`
              : null,
            profileWallpaperUrl,
            profileWallpaperVideoUrl,
            profileWallpaperVideoType: profileBackground?.animation?.contentType || null,
            miniProfileBackgroundUrl,
            miniProfileBackgroundVideoUrl,
            miniProfileBackgroundVideoType: miniProfileBackground?.animation?.contentType || null,
            avatarFrameUrl
          }
        : {
            personaName: 'Steam Client',
            steamId: 'N/A',
            avatarUrl: null,
            profileWallpaperUrl: null,
            profileWallpaperVideoUrl: null,
            profileWallpaperVideoType: null,
            miniProfileBackgroundUrl: null,
            miniProfileBackgroundVideoUrl: null,
            miniProfileBackgroundVideoType: null,
            avatarFrameUrl: null
          },
      activeSessionsCount: runtime.activeSessions.size,
      customPresence,
      profilePreferences: getPublicAccountProfilePreferences(activeUser?.steamId)
    });
    syncFriendInviteAutoAccept();
  });

  app.get('/api/profile-preferences', (req, res) => {
    const steamPath = getSteamPath();
    const activeUser = getConnectedSteamUser(steamPath);
    if (!steamPath || !activeUser) {
      return res.status(503).json({ success: false, error: 'Steam is not connected.' });
    }
    syncFriendInviteAutoAccept();
    res.json({
      success: true,
      steamId: activeUser.steamId,
      preferences: getPublicAccountProfilePreferences(activeUser.steamId)
    });
  });

  app.put('/api/profile-preferences', (req, res) => {
    const steamPath = getSteamPath();
    const activeUser = getConnectedSteamUser(steamPath);
    if (!steamPath || !activeUser) {
      return res.status(503).json({ success: false, error: 'Steam is not connected.' });
    }

    const body = req.body || {};
    const hasToggle = Object.prototype.hasOwnProperty.call(body, 'autoAcceptFriendInvites');
    const clearRecent = body.clearRecentlyAcceptedFriends === true;
    if (!hasToggle && !clearRecent) {
      return res.status(400).json({ success: false, error: 'No profile preference updates were provided.' });
    }
    if (hasToggle && typeof body.autoAcceptFriendInvites !== 'boolean') {
      return res.status(400).json({
        success: false,
        error: 'autoAcceptFriendInvites must be a boolean.'
      });
    }

    try {
      if (hasToggle) {
        setAutoAcceptFriendInvites(activeUser.steamId, body.autoAcceptFriendInvites);
      }
      if (clearRecent) {
        clearAutoAcceptedFriendsForAccount(activeUser.steamId);
      }
      res.json({
        success: true,
        steamId: activeUser.steamId,
        preferences: getPublicAccountProfilePreferences(activeUser.steamId)
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        error: error.message || 'HollowRun could not update profile preferences.'
      });
    }
  });

  app.post('/api/presence/setup', async (req, res) => {
    if (req.body?.confirm !== true) {
      return res.status(400).json({ success: false, error: 'Explicit confirmation is required.' });
    }

    const steamPath = getSteamPath();
    const activeUser = getConnectedSteamUser(steamPath);
    if (!steamPath || !activeUser) {
      return res.status(503).json({ success: false, error: 'Steam is not connected.' });
    }
    if (!getWorkerExecutablePath()) {
      return res.status(503).json({ success: false, error: 'HollowRun worker files are missing.' });
    }

    const markerPath = getSteamDebugMarkerPath(steamPath);
    let markerCreated = false;
    try {
      if (!fs.existsSync(markerPath)) {
        fs.writeFileSync(markerPath, '', { flag: 'wx' });
        runtime.ghostConfig.markerOwned = true;
        markerCreated = true;
      }
    } catch (error) {
      return res.status(500).json({
        success: false,
        error: `HollowRun could not enable Steam UI access: ${error.message}`
      });
    }

    const previousEnabled = runtime.ghostConfig.enabled;
    runtime.ghostConfig.enabled = true;
    if (!saveGhostConfig()) {
      runtime.ghostConfig.enabled = previousEnabled;
      if (markerCreated) {
        try { fs.unlinkSync(markerPath); } catch {}
        runtime.ghostConfig.markerOwned = false;
      }
      return res.status(500).json({ success: false, error: 'HollowRun could not save the ghost setting.' });
    }

    runtime.ghostDebuggerState.checkedAt = 0;
    const debuggerReady = await refreshGhostDebuggerState(true);
    res.json({
      success: true,
      optedIn: true,
      debuggerReady,
      restartRequired: !debuggerReady,
      message: debuggerReady
        ? 'The hidden Steam ghost is ready.'
        : 'Restart Steam once, then reopen HollowRun.'
    });
  });

  app.delete('/api/presence/setup', async (req, res) => {
    const steamPath = getSteamPath();
    const activeUser = getConnectedSteamUser(steamPath);
    const entry = getGhostShortcutEntry(activeUser?.steamId);
    const debuggerWasReady = runtime.ghostConfig.enabled
      ? await refreshGhostDebuggerState(true)
      : runtime.ghostDebuggerState.ready;
    await stopGhostPresence({ remove: true, appId: entry.appId });

    let markerRemoved = false;
    const markerPath = getSteamDebugMarkerPath(steamPath);
    if (runtime.ghostConfig.markerOwned && markerPath) {
      try {
        if (fs.existsSync(markerPath)) fs.unlinkSync(markerPath);
        markerRemoved = true;
      } catch {
        return res.status(500).json({
          success: false,
          error: 'The ghost stopped, but HollowRun could not remove the Steam UI access marker.'
        });
      }
    }

    if (activeUser?.steamId) delete runtime.ghostConfig.shortcuts[activeUser.steamId];
    runtime.ghostConfig.enabled = false;
    runtime.ghostConfig.markerOwned = false;
    if (!saveGhostConfig()) {
      return res.status(500).json({
        success: false,
        error: 'The ghost stopped, but HollowRun could not save the disabled setting.'
      });
    }
    res.json({
      success: true,
      markerRemoved,
      restartRequired: markerRemoved && debuggerWasReady
    });
  });

  app.post('/api/presence', async (req, res) => {
    const presenceText = normalizeCustomPresence(req.body?.text);
    if (presenceText === null) {
      return res.status(400).json({ success: false, error: 'Enter a status no longer than 240 UTF-8 bytes.' });
    }

    const steamPath = getSteamPath();
    const activeUser = getConnectedSteamUser(steamPath);
    if (!activeUser) {
      return res.status(503).json({ success: false, error: 'Steam is not connected.' });
    }
    if (!runtime.ghostConfig.enabled) {
      return res.status(409).json({ success: false, error: 'Enable the experimental hidden ghost first.' });
    }
    if (!await refreshGhostDebuggerState(true)) {
      return res.status(409).json({
        success: false,
        error: 'Steam UI access is not ready. Restart Steam after enabling the ghost feature.'
      });
    }

    try {
      const result = await runGhostPresence(activeUser.steamId, presenceText);
      res.json({ success: true, text: result.text, appliedCount: 1, hidden: result.hidden });
    } catch (error) {
      res.status(502).json({ success: false, error: error.message || 'Steam did not start the hidden ghost.' });
    }
  });

  app.delete('/api/presence', async (req, res) => {
    const steamPath = getSteamPath();
    const activeUser = getConnectedSteamUser(steamPath);
    const entry = getGhostShortcutEntry(activeUser?.steamId);
    if (runtime.ghostConfig.enabled) await refreshGhostDebuggerState(true);
    const stopped = await stopGhostPresence({ appId: entry.appId });
    if (activeUser?.steamId && !updateGhostShortcutEntry(activeUser.steamId, { text: '' })) {
      return res.status(500).json({
        success: false,
        error: 'The ghost stopped, but HollowRun could not save the cleared setting.'
      });
    }
    res.json({ success: true, text: '', stopped });
  });

  // Resolve the connected account's public avatar through Steam Community and
  // proxy only that validated image through a revisioned same-origin route.
  app.get('/api/steam-avatar/:steamid', async (req, res) => {
    const steamPath = getSteamPath();
    const activeUser = getConnectedSteamUser(steamPath);
    if (!activeUser || req.params.steamid !== activeUser.steamId) return res.status(404).end();

    const avatarState = getPublicSteamAvatarState(activeUser);
    const avatar = avatarState?.resolved ? avatarState.avatar : null;
    if (!avatar) return res.status(404).end();

    const canonicalUrl = `/api/steam-avatar/${activeUser.steamId}?v=${avatar.revision}`;
    if (req.query.v !== avatar.revision) return res.redirect(307, canonicalUrl);

    const etag = `"avatar-${avatar.revision}"`;
    res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
    res.setHeader('ETag', etag);
    if (req.get('if-none-match') === etag) return res.status(304).end();

    const image = await downloadPublicSteamAvatar(avatar);
    if (!image) return res.status(502).end();

    res.setHeader('Content-Type', image.contentType);
    res.setHeader('Content-Length', image.data.length);
    res.setHeader('Content-Disposition', 'inline');
    res.send(image.data);
  });

  // Proxy only the active account's equipped profile background. It is resolved
  // once per desktop launch from the public profile, with Steam's local cache as
  // an offline fallback, then served through a revisioned same-origin URL.
  app.get('/api/steam-profile-background/:steamid', async (req, res) => {
    const steamPath = getSteamPath();
    const activeUser = getConnectedSteamUser(steamPath);
    if (!activeUser) return res.status(503).json({ success: false, reason: 'steam-client-unavailable' });
    if (req.params.steamid !== activeUser.steamId) return res.status(404).end();

    const background = getLaunchProfileDecorations(steamPath, activeUser).background;
    if (!background) return res.status(404).end();

    const canonicalUrl = `/api/steam-profile-background/${activeUser.steamId}?v=${background.revision}`;
    if (req.query.v !== background.revision) return res.redirect(307, canonicalUrl);

    const etag = `"${background.revision}"`;
    res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
    res.setHeader('ETag', etag);
    if (req.get('if-none-match') === etag) return res.status(304).end();

    const image = await downloadProfileWallpaper(background);
    if (!image) return res.status(502).end();

    res.setHeader('Content-Type', image.contentType);
    res.setHeader('Content-Length', image.data.length);
    res.setHeader('Content-Disposition', 'inline');
    res.send(image.data);
  });

  app.get('/api/steam-profile-background/:steamid/animation', async (req, res) => {
    const steamPath = getSteamPath();
    const activeUser = getConnectedSteamUser(steamPath);
    if (!activeUser) return res.status(503).json({ success: false, reason: 'steam-client-unavailable' });
    if (req.params.steamid !== activeUser.steamId) return res.status(404).end();

    const background = getLaunchProfileDecorations(steamPath, activeUser).background;
    const animation = background?.animation;
    if (!animation) return res.status(404).end();

    const canonicalUrl = `/api/steam-profile-background/${activeUser.steamId}/animation?v=${animation.revision}`;
    if (req.query.v !== animation.revision) return res.redirect(307, canonicalUrl);

    const etag = `"animation-${animation.revision}"`;
    res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
    res.setHeader('ETag', etag);
    if (!req.get('range') && req.get('if-none-match') === etag) return res.status(304).end();

    const video = await downloadProfileWallpaperAnimation(animation);
    if (!video) return res.status(502).end();

    res.setHeader('Content-Disposition', 'inline');
    sendBufferWithRange(req, res, video);
  });

  app.get('/api/steam-profile-decoration/:steamid/mini-background/animation', async (req, res) => {
    const steamPath = getSteamPath();
    const activeUser = getConnectedSteamUser(steamPath);
    if (!activeUser || req.params.steamid !== activeUser.steamId) return res.status(404).end();

    const animation = getLaunchProfileDecorations(
      steamPath,
      activeUser
    ).miniBackground?.animation;
    if (!animation) return res.status(404).end();

    const canonicalUrl = `/api/steam-profile-decoration/${activeUser.steamId}/mini-background/animation?v=${animation.revision}`;
    if (req.query.v !== animation.revision) return res.redirect(307, canonicalUrl);

    const etag = `"mini-background-animation-${animation.revision}"`;
    res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
    res.setHeader('ETag', etag);
    if (!req.get('range') && req.get('if-none-match') === etag) return res.status(304).end();

    const video = await downloadProfileWallpaperAnimation(animation);
    if (!video) return res.status(502).end();

    res.setHeader('Content-Disposition', 'inline');
    sendBufferWithRange(req, res, video);
  });

  app.get('/api/steam-profile-decoration/:steamid/:kind', async (req, res) => {
    const kindMap = {
      'mini-background': 'miniBackground',
      'avatar-frame': 'avatarFrame'
    };
    const decorationKey = kindMap[req.params.kind];
    if (!decorationKey) return res.status(404).end();

    const steamPath = getSteamPath();
    const activeUser = getConnectedSteamUser(steamPath);
    if (!activeUser || req.params.steamid !== activeUser.steamId) return res.status(404).end();

    const decoration = getLaunchProfileDecorations(steamPath, activeUser)[decorationKey];
    if (!decoration) return res.status(404).end();

    const canonicalUrl = `/api/steam-profile-decoration/${activeUser.steamId}/${req.params.kind}?v=${decoration.revision}`;
    if (req.query.v !== decoration.revision) return res.redirect(307, canonicalUrl);

    const etag = `"${req.params.kind}-${decoration.revision}"`;
    res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
    res.setHeader('ETag', etag);
    if (req.get('if-none-match') === etag) return res.status(304).end();

    const image = await downloadProfileWallpaper(decoration);
    if (!image) return res.status(502).end();

    res.setHeader('Content-Type', image.contentType);
    res.setHeader('Content-Length', image.data.length);
    res.setHeader('Content-Disposition', 'inline');
    res.send(image.data);
  });

  // Serve only known Steam artwork filenames from the numeric AppID directory.
  app.get('/api/steam-art/:appid/:kind', (req, res) => {
    const appId = parseAppId(req.params.appid);
    const kind = req.params.kind;
    if (appId === null || (kind !== 'header' && kind !== 'icon')) {
      return res.status(400).end();
    }

    const artPath = getLocalSteamArtPath(getSteamPath(), appId, kind);
    if (!artPath) return res.status(404).end();
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.sendFile(artPath);
  });

  // Full active-account library with playtime data
  app.get('/api/games', async (req, res) => {
    try {
      const steamPath = getSteamPath();
      const libraryGames = await scanFullLibrary(steamPath, {
        allowStaleOwnership: req.query.startup === '1'
      });

      const totalPlaytime = libraryGames.reduce((sum, game) => sum + (game.playtimeMinutes || 0), 0);
      const installedCount = libraryGames.filter(game => game.installed).length;
      const historyCount = libraryGames.filter(game => game.source === 'history').length;

      res.json({
        success: true,
        installed: libraryGames,
        libraryStats: {
          totalGames: libraryGames.length,
          installedGames: installedCount,
          historyGames: historyCount,
          totalPlaytimeMinutes: totalPlaytime,
          totalPlaytimeHours: +(totalPlaytime / 60).toFixed(1)
        }
      });
    } catch (error) {
      res.status(500).json({ success: false, error: 'Could not verify the active Steam library.' });
    }
  });

  // Uses the authenticated session already held by the running Steam client.
  // The worker keeps Steam's short-lived Community token in memory only.
  app.get('/api/card-drops', async (req, res) => {
    const steamPath = getSteamPath();
    const activeUser = getConnectedSteamUser(steamPath);
    if (!activeUser || !/^7656\d{13}$/.test(activeUser.steamId)) {
      return res.status(503).json({ success: false, reason: 'steam-client-unavailable' });
    }

    const result = await getCardDropsForActiveAccount(activeUser.steamId, req.query.force === '1');
    if (!result.success) return res.status(503).json(result);
    res.setHeader('Cache-Control', 'no-store');
    return res.json(result);
  });

  app.get('/api/card-drops/stream', async (req, res) => {
    const steamPath = getSteamPath();
    const activeUser = getConnectedSteamUser(steamPath);
    if (!activeUser || !/^7656\d{13}$/.test(activeUser.steamId)) {
      return res.status(503).json({ success: false, reason: 'steam-client-unavailable' });
    }

    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.flushHeaders();

    let disconnected = false;
    res.on('close', () => {
      if (!res.writableEnded) disconnected = true;
    });
    const send = message => {
      if (!disconnected && !res.writableEnded) res.write(`${JSON.stringify(message)}\n`);
    };

    const result = await getCardDropsForActiveAccount(
      activeUser.steamId,
      req.query.force === '1',
      send
    );
    send(result);
    if (!res.writableEnded) res.end();
  });

  app.get('/api/card-drops/check/:appid', async (req, res) => {
    const appId = parseAppId(req.params.appid);
    if (appId === null || !isUsableGameAppId(appId)) {
      return res.status(400).json({ success: false, reason: 'invalid-appid' });
    }

    const steamPath = getSteamPath();
    const activeUser = getConnectedSteamUser(steamPath);
    if (!activeUser || !/^7656\d{13}$/.test(activeUser.steamId)) {
      return res.status(503).json({ success: false, reason: 'steam-client-unavailable' });
    }

    const result = await requestCardDropCountFromWorker(activeUser.steamId, appId);
    if (!result.success) return res.status(503).json(result);
    updateCachedCardDropCount(activeUser.steamId, appId, result.dropsRemaining);
    res.setHeader('Cache-Control', 'no-store');
    return res.json(result);
  });

  // Achievement data is read from the local authenticated Steam client. HollowRun
  // does not alter Steam achievement state or communicate with ranking services.
  app.get('/api/achievements/:appid', async (req, res) => {
    const appId = parseAppId(req.params.appid);
    if (appId === null || !isUsableGameAppId(appId)) {
      return res.status(400).json({ success: false, reason: 'invalid-appid' });
    }
    const activeUser = getConnectedSteamUser(getSteamPath());
    if (!activeUser || !/^7656\d{13}$/.test(activeUser.steamId)) {
      return res.status(503).json({ success: false, reason: 'steam-client-unavailable' });
    }
    const result = await requestAchievementSummaryFromWorker(activeUser.steamId, appId);
    if (!result.success) return res.status(503).json(result);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ...result, percent: result.total > 0 ? Math.round((result.unlocked / result.total) * 100) : 0 });
  });

  app.post('/api/achievements/:appid', async (req, res) => {
    const appId = parseAppId(req.params.appid);
    const achievementId = typeof req.body?.achievementId === 'string' ? req.body.achievementId.trim() : '';
    const action = req.body?.action;
    if (appId === null || !isUsableGameAppId(appId) || !achievementId || achievementId.length > 256
      || (action !== 'unlock' && action !== 'lock')) {
      return res.status(400).json({ success: false, reason: 'invalid-request' });
    }
    const activeUser = getConnectedSteamUser(getSteamPath());
    if (!activeUser || !/^7656\d{13}$/.test(activeUser.steamId)) {
      return res.status(503).json({ success: false, reason: 'steam-client-unavailable' });
    }
    const result = await updateAchievementFromWorker(activeUser.steamId, appId, achievementId, action);
    if (!result.success) return res.status(503).json(result);
    return res.json(result);
  });

  app.post('/api/achievements/:appid/all', async (req, res) => {
    const appId = parseAppId(req.params.appid);
    const action = req.body?.action;
    if (appId === null || !isUsableGameAppId(appId) || (action !== 'unlock' && action !== 'lock')) {
      return res.status(400).json({ success: false, reason: 'invalid-request' });
    }
    const activeUser = getConnectedSteamUser(getSteamPath());
    if (!activeUser || !/^7656\d{13}$/.test(activeUser.steamId)) {
      return res.status(503).json({ success: false, reason: 'steam-client-unavailable' });
    }
    const result = await updateAllAchievementsFromWorker(activeUser.steamId, appId, action);
    if (!result.success) return res.status(503).json(result);
    return res.json(result);
  });

  app.get('/api/achievements/:appid/icon/:achievementid', async (req, res) => {
    const appId = parseAppId(req.params.appid);
    const achievementId = typeof req.params.achievementid === 'string' ? req.params.achievementid.trim() : '';
    if (appId === null || !isUsableGameAppId(appId) || !achievementId || achievementId.length > 256) return res.status(400).end();
    const activeUser = getConnectedSteamUser(getSteamPath());
    if (!activeUser || !/^7656\d{13}$/.test(activeUser.steamId)) return res.status(503).end();
    const cacheKey = `${activeUser.steamId}:${appId}:${achievementId}`;
    const cached = runtime.achievementIconCache.get(cacheKey);
    const image = cached && Date.now() - cached.cachedAt < ACHIEVEMENT_ICON_CACHE_MAX_AGE_MS
      ? cached.image
      : await requestAchievementIconFromWorker(activeUser.steamId, appId, achievementId);
    if (!image) return res.status(404).end();
    if (!cached || cached.image !== image) runtime.achievementIconCache.set(cacheKey, { image, cachedAt: Date.now() });
    res.setHeader('Cache-Control', 'private, max-age=1800');
    res.setHeader('Content-Type', 'image/bmp');
    return res.send(image);
  });

  // Fetch detailed Steam info for a specific game
  app.get('/api/game-info/:appid', async (req, res) => {
    const appId = parseAppId(req.params.appid);
    if (appId === null) return res.status(400).json({ success: false, error: 'Invalid AppID' });

    const info = await fetchSteamGameInfo(appId);
    if (!info) return res.json({ success: false, error: 'Could not fetch game info from Steam' });
    res.json({ success: true, gameInfo: info });
  });

  // Batch enrich multiple games with Steam metadata
  app.post('/api/enrich-games', async (req, res) => {
    const { appids } = req.body ?? {};
    if (!Array.isArray(appids) || appids.length === 0) {
      return res.status(400).json({ success: false, error: 'Provide an array of appids' });
    }

    // A page plus its immediate neighbours fits comfortably in one bounded batch.
    const limited = [...new Set(appids.slice(0, 64).map(parseAppId).filter(id => id !== null))];
    if (limited.length === 0) {
      return res.status(400).json({ success: false, error: 'No valid AppIDs provided' });
    }
    const enriched = await batchFetchGameInfo(limited);
    const compactGames = {};
    for (const [appId, info] of Object.entries(enriched)) {
      compactGames[appId] = {
        appid: info.appid,
        name: info.name,
        headerImage: info.headerImage || getDefaultHeaderImage(appId),
        capsuleImage: info.capsuleImage || null,
        metadataReady: hasFreshGameInfo(info)
      };
    }
    res.json({ success: true, games: compactGames });
  });

  // Steam Store live search
  app.get('/api/search-steam-store', async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    if (query.length < 2) return res.json({ success: true, results: [] });

    try {
      const url = `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(query)}&l=english&cc=US`;
      const data = await fetchJson(url);
      if (!data) return res.status(502).json({ success: false, error: 'Steam Store API error' });
      const results = (Array.isArray(data.items) ? data.items : [])
        .slice(0, 50)
        .map(item => {
          const appId = parseIdleAppId(item?.id);
          if (appId === null) return null;
          const finalPrice = Number(item?.price?.final);
          return {
            appid: appId,
            name: normalizeGameName(item?.name, appId),
            headerImage: getDefaultHeaderImage(appId),
            price: Number.isFinite(finalPrice) ? (finalPrice / 100).toFixed(2) : 'Free',
            category: 'Steam Store Search'
          };
        })
        .filter(Boolean);
      res.json({ success: true, results });
    } catch (err) {
      res.status(502).json({ success: false, error: 'Steam Store request failed' });
    }
  });

  // Sessions
  app.get('/api/sessions', (req, res) => {
    res.json({ success: true, sessions: Array.from(runtime.activeSessions.values()).map(getSessionInfo) });
  });

  // Start Idle
  app.post('/api/idle/start', async (req, res) => {
    const { appid, appids, name } = req.body ?? {};
    if (appids !== undefined && !Array.isArray(appids)) {
      return res.status(400).json({ success: false, error: 'appids must be an array' });
    }

    const requestedIds = Array.isArray(appids) ? appids : (appid !== undefined ? [appid] : []);
    if (requestedIds.length === 0) return res.status(400).json({ success: false, error: 'No AppID specified' });
    if (requestedIds.length > MAX_IDLE_SESSIONS) {
      return res.status(400).json({ success: false, error: `At most ${MAX_IDLE_SESSIONS} AppIDs can be started at once` });
    }

    const targetIds = [...new Set(requestedIds.map(parseIdleAppId))];
    if (targetIds.includes(null)) {
      return res.status(400).json({ success: false, error: 'One or more AppIDs are invalid' });
    }

    const results = [];
    for (const appId of targetIds) {
      results.push({ appid: appId, ...(await startIdleSession(appId, name)) });
    }
    if (results.some(result => result.success)) scheduleGhostReassert();
    res.json({ success: true, results });
  });

  // Stop Idle
  app.post('/api/idle/stop', (req, res) => {
    const appId = parseAppId(req.body?.appid);
    if (appId === null) return res.status(400).json({ success: false, error: 'Valid AppID required' });
    res.json(stopIdleSession(appId));
  });

  // Stop All
  app.post('/api/idle/stop-all', (req, res) => {
    const stopped = [];
    for (const appId of Array.from(runtime.activeSessions.keys())) { stopIdleSession(appId); stopped.push(appId); }
    res.json({ success: true, stoppedCount: stopped.length, stoppedAppIds: stopped });
  });

  app.post('/api/shutdown', (req, res) => {
    res.json({ success: true });
    res.once('finish', scheduleShutdown);
    setTimeout(scheduleShutdown, 50);
  });
}
