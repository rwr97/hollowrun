import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import {
  getDisplayGameName, getLastPlayedTime, getPaginationItems, hasPlaceholderGameName, isUsableGameAppId, normalizeCardDropGames
} from '../app-utils.js';
import { GAMES_PER_PAGE, MAX_RECENT_GAMES, METADATA_CHUNK_SIZE, NEIGHBOUR_PREFETCH_DELAY_MS, LIBRARY_REFRESH_INTERVAL_MS, CARD_DROP_REFRESH_INTERVAL_MS, QUEUE_CARD_DROP_REFRESH_INTERVAL_MS, BULK_QUEUE_CARD_DROP_REFRESH_INTERVAL_MS, RUNNING_CARD_DROP_CHECK_CONCURRENCY, MAX_CONCURRENT_CARD_GAMES, TASK_QUEUE_STORAGE_PREFIX, FAVORITE_GAMES_STORAGE_PREFIX } from './constants.js';
import { requestJson, streamCardDrops, readStoredTaskQueue, readFavoriteGames } from './api.js';
import { clearBusyCursor, setAppReadyCursorMode } from './clearBusyCursor.js';

const DEFAULT_THEME_COLOR = '#078ff2';
const THEME_COLOR_STORAGE_KEY = 'hollowrun.theme-color.v1';
const LIGHT_MODE_STORAGE_KEY = 'hollowrun.light-mode.v1';
const PROFILE_DECORATIONS_STORAGE_KEY = 'hollowrun.show-profile-decorations.v1';

function readThemeColor() {
  try {
    const storedColor = localStorage.getItem(THEME_COLOR_STORAGE_KEY);
    return /^#[0-9a-f]{6}$/i.test(storedColor || '') ? storedColor.toLowerCase() : DEFAULT_THEME_COLOR;
  } catch {
    return DEFAULT_THEME_COLOR;
  }
}

function readLightMode() {
  try {
    return localStorage.getItem(LIGHT_MODE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function readShowProfileDecorations() {
  try {
    return localStorage.getItem(PROFILE_DECORATIONS_STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function useHollowRunApp() {
  const [status, setStatus] = useState(null);
  const [games, setGames] = useState({ installed: [], libraryStats: null });
  const [sessions, setSessions] = useState([]);
  const [autoStopCardDrops, setAutoStopCardDrops] = useState(() => {
    try {
      return localStorage.getItem('hollowrun.auto-stop-card-drops.v1') !== 'false';
    } catch {
      return true;
    }
  });
  const [activeTab, setActiveTab] = useState('installed');
  const [achievementSearchQuery, setAchievementSearchQuery] = useState('');
  const [isAchievementEditMode, setIsAchievementEditMode] = useState(false);
  const [selectedAchievementGame, setSelectedAchievementGame] = useState(null);
  const [achievementSummary, setAchievementSummary] = useState({ status: 'idle', data: null });
  const [favoriteGames, setFavoriteGames] = useState([]);
  const [achievementPendingId, setAchievementPendingId] = useState(null);
  const [achievementBulkPending, setAchievementBulkPending] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [storeSearchResults, setStoreSearchResults] = useState([]);
  const [isStoreSearchPending, setIsStoreSearchPending] = useState(false);
  const [enrichedGameInfo, setEnrichedGameInfo] = useState({});
  const enrichmentInFlight = useRef(new Set());
  const [gamePage, setGamePage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');
  const [appSettings, setAppSettings] = useState(null);
  const [themeColor, setThemeColor] = useState(readThemeColor);
  const [isLightMode, setIsLightMode] = useState(readLightMode);
  const [showProfileDecorations, setShowProfileDecorations] = useState(readShowProfileDecorations);
  const [settingsPendingAction, setSettingsPendingAction] = useState(null);
  const [settingsFeedback, setSettingsFeedback] = useState(null);
  const [profilePreferences, setProfilePreferences] = useState(null);
  const [profilePreferencesPending, setProfilePreferencesPending] = useState(false);
  const [profilePreferencesFeedback, setProfilePreferencesFeedback] = useState(null);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [avatarLoadFailed, setAvatarLoadFailed] = useState(false);
  const [avatarFrameLoadFailed, setAvatarFrameLoadFailed] = useState(false);
  const [miniBackgroundLoadFailed, setMiniBackgroundLoadFailed] = useState(false);
  const [miniBackgroundVideoLoadFailed, setMiniBackgroundVideoLoadFailed] = useState(false);
  const [profileWallpaperVideoLoadFailed, setProfileWallpaperVideoLoadFailed] = useState(false);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [presenceDraft, setPresenceDraft] = useState('');
  const [presencePending, setPresencePending] = useState(false);
  const [presenceFeedback, setPresenceFeedback] = useState(null);
  const [queuedGames, setQueuedGames] = useState([]);
  const [queueOwnerSteamId, setQueueOwnerSteamId] = useState(null);
  const [isQueueStarting, setIsQueueStarting] = useState(false);
  const [isOverflowQueueActive, setIsOverflowQueueActive] = useState(false);
  const [bulkQueueAppIds, setBulkQueueAppIds] = useState([]);
  const [bulkQueueDropCounts, setBulkQueueDropCounts] = useState({});
  const [cardDrops, setCardDrops] = useState({
    status: 'idle', games: [], incomplete: false, scannedPages: 0, totalPages: 0
  });
  const queueStartInFlight = useRef(false);
  const overflowQueueAdvancePending = useRef(false);
  const autoStopCardDropsRef = useRef(autoStopCardDrops);
  autoStopCardDropsRef.current = autoStopCardDrops;
  const cardScanRequestId = useRef(0);
  const cardScanAbortController = useRef(null);
  const cardDropChecksInFlight = useRef(new Set());
  const runningCardDropRefreshInFlight = useRef(false);
  const bulkQueueStopsInFlight = useRef(new Set());
  const autoStopRunsInFlight = useRef(new Set());
  const autoStopEligibleAppIds = useRef(new Set());
  const profileMenuRef = useRef(null);
  const isBulkQueueActive = bulkQueueAppIds.length > 0;
  const isAnyQueueActive = isBulkQueueActive;

  useLayoutEffect(() => {
    const channels = [
      parseInt(themeColor.slice(1, 3), 16),
      parseInt(themeColor.slice(3, 5), 16),
      parseInt(themeColor.slice(5, 7), 16)
    ];
    const linearChannels = channels.map(channel => {
      const normalized = channel / 255;
      return normalized <= 0.04045
        ? normalized / 12.92
        : ((normalized + 0.055) / 1.055) ** 2.4;
    });
    const luminance = linearChannels[0] * 0.2126
      + linearChannels[1] * 0.7152
      + linearChannels[2] * 0.0722;

    document.documentElement.style.setProperty('--accent', themeColor);
    document.documentElement.style.setProperty('--accent-rgb', channels.join(', '));
    document.documentElement.style.setProperty('--accent-contrast', luminance > 0.179 ? '#111111' : '#ffffff');
  }, [themeColor]);

  useLayoutEffect(() => {
    if (isLightMode) {
      document.documentElement.dataset.theme = 'light';
    } else {
      delete document.documentElement.dataset.theme;
    }
    window.hollowrun?.setLightMode?.(isLightMode).catch(error => {
      setSettingsFeedback({
        type: 'error',
        text: `Appearance changed, but the window controls could not be updated: ${error.message}`
      });
    });
  }, [isLightMode]);

  const handleThemeColorChange = color => {
    setThemeColor(color);
    setSettingsFeedback(null);
    try {
      localStorage.setItem(THEME_COLOR_STORAGE_KEY, color);
    } catch (error) {
      setSettingsFeedback({
        type: 'error',
        text: `Theme color changed for this session, but could not be saved: ${error.message}`
      });
    }
  };

  const handleLightModeChange = enabled => {
    setIsLightMode(enabled);
    setSettingsFeedback(null);
    try {
      localStorage.setItem(LIGHT_MODE_STORAGE_KEY, String(enabled));
    } catch (error) {
      setSettingsFeedback({
        type: 'error',
        text: `Appearance changed for this session, but could not be saved: ${error.message}`
      });
    }
  };

  const handleProfileDecorationsChange = enabled => {
    setShowProfileDecorations(enabled);
    setSettingsFeedback(null);
    try {
      localStorage.setItem(PROFILE_DECORATIONS_STORAGE_KEY, String(enabled));
    } catch (error) {
      setSettingsFeedback({
        type: 'error',
        text: `Profile appearance changed for this session, but could not be saved: ${error.message}`
      });
    }
  };

  const handleResetThemeColor = () => handleThemeColorChange(DEFAULT_THEME_COLOR);

  const manuallyRunningAppIdsKey = useMemo(() => {
    const queueManagedAppIds = new Set(bulkQueueAppIds);

    return Array.from(new Set(sessions
      .map(session => Number(session?.appId))
      .filter(appId => isUsableGameAppId(appId) && !queueManagedAppIds.has(appId))))
      .sort((left, right) => left - right)
      .join(',');
  }, [bulkQueueAppIds, sessions]);

  useEffect(() => {
    try {
      localStorage.setItem('hollowrun.auto-stop-card-drops.v1', String(autoStopCardDrops));
    } catch {
      // The toggle remains available for this session if storage is unavailable.
    }
  }, [autoStopCardDrops]);
  
  const fetchData = useCallback(async () => {
    try {
      const [statusRes, gamesRes, sessionsRes] = await Promise.all([
        requestJson('/status'),
        requestJson('/games?startup=1'),
        requestJson('/sessions')
      ]);
      setStatus(statusRes);
      setProfilePreferences(statusRes.profilePreferences || null);
      setGames(gamesRes);
      setSessions(sessionsRes.sessions || []);
      setErrorMessage(previous => previous.startsWith('Failed to connect to the HollowRun backend:') ? '' : previous);
    } catch (err) {
      setErrorMessage(`Failed to connect to the HollowRun backend: ${err.message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchActivityData = useCallback(async () => {
    try {
      const [statusRes, sessionsRes] = await Promise.all([
        requestJson('/status'),
        requestJson('/sessions')
      ]);
      setStatus(statusRes);
      setProfilePreferences(statusRes.profilePreferences || null);
      setSessions(sessionsRes.sessions || []);
      setErrorMessage(previous => previous.startsWith('Failed to connect to the HollowRun backend:') ? '' : previous);
    } catch (err) {
      setErrorMessage(`Failed to connect to the HollowRun backend: ${err.message}`);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!window.hollowrun?.getSettings) {
      setAppSettings({
        diagnostics: {
          autoSendCrashReports: false,
          reportingConfigured: false,
          reportingActive: false,
          restartRequired: false
        },
        updates: {
          automaticUpdates: true
        }
      });
      return undefined;
    }

    window.hollowrun.getSettings()
      .then(settings => {
        if (!cancelled) setAppSettings(settings);
      })
      .catch(error => {
        if (!cancelled) setSettingsFeedback({ type: 'error', text: error.message });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleToggleAutomaticUpdates = async enabled => {
    setSettingsPendingAction('toggle-updates');
    setSettingsFeedback(null);
    try {
      if (!window.hollowrun?.setAutomaticUpdates) {
        setAppSettings(previous => ({
          ...previous,
          updates: { automaticUpdates: enabled }
        }));
      } else {
        setAppSettings(await window.hollowrun.setAutomaticUpdates(enabled));
      }
      setSettingsFeedback({
        area: 'updates',
        type: 'success',
        text: enabled
          ? 'Automatic updates are on. HollowRun will ask you to confirm before it downloads or installs a new version.'
          : 'Automatic updates are off. Use Check for updates when you want to look for a new version.'
      });
    } catch (error) {
      setSettingsFeedback({ area: 'updates', type: 'error', text: error.message });
    } finally {
      setSettingsPendingAction(null);
    }
  };

  const handleToggleCrashReports = async enabled => {
    setSettingsPendingAction('toggle');
    setSettingsFeedback(null);
    try {
      const settings = await window.hollowrun.setAutomaticCrashReports(enabled);
      setAppSettings(settings);
      setSettingsFeedback({
        type: 'success',
        text: enabled
          ? 'Automatic crash reports will be enabled after restart.'
          : 'Automatic crash reports are disabled. Restart to remove the active crash monitor.'
      });
    } catch (error) {
      setSettingsFeedback({ type: 'error', text: error.message });
    } finally {
      setSettingsPendingAction(null);
    }
  };

  const handleRestartApp = async () => {
    setSettingsPendingAction('restart');
    setSettingsFeedback(null);
    try {
      await window.hollowrun.restart();
    } catch (error) {
      setSettingsFeedback({ type: 'error', text: error.message });
      setSettingsPendingAction(null);
    }
  };

  const handleClearCache = async () => {
    if (!window.hollowrun?.clearCacheAndRestart) return;
    if (!window.confirm('Clear HollowRun’s cached data and restart now? Your settings will be kept.')) return;
    setSettingsPendingAction('clear-cache');
    setSettingsFeedback(null);
    try {
      await window.hollowrun.clearCacheAndRestart();
    } catch (error) {
      setSettingsFeedback({ type: 'error', text: `Could not clear the app cache: ${error.message}` });
      setSettingsPendingAction(null);
    }
  };

  const handleCheckForUpdates = async () => {
    if (!window.hollowrun?.checkForUpdates) return;
    setSettingsPendingAction('update');
    setSettingsFeedback(null);
    try {
      const result = await window.hollowrun.checkForUpdates();
      if (result?.status === 'current') {
        setSettingsFeedback({
          area: 'updates',
          type: 'success',
          text: `HollowRun is up to date${result.version ? ` (v${result.version})` : ''}.`
        });
      } else if (result?.status === 'available') {
        setSettingsFeedback({
          area: 'updates',
          type: 'success',
          text: `HollowRun ${result.version ? `v${result.version} ` : ''}is available. Confirm the update prompt before it downloads.`
        });
      } else if (result?.status === 'downloading') {
        setSettingsFeedback({
          area: 'updates',
          type: 'success',
          text: `HollowRun ${result.version ? `v${result.version} ` : ''}is downloading. HollowRun will ask you to restart before it installs.`
        });
      } else if (result?.status === 'downloaded') {
        setSettingsFeedback({
          area: 'updates',
          type: 'success',
          text: `HollowRun v${result.version} is ready. Choose Restart now in the update prompt to install it.`
        });
      } else if (result?.status === 'unsupported') {
        setSettingsFeedback({
          area: 'updates',
          type: 'info',
          text: 'Update checks are available in packaged Windows builds. Use View releases for manual downloads.'
        });
      } else if (result?.status === 'unavailable') {
        setSettingsFeedback({
          area: 'updates',
          type: 'info',
          text: 'Portable update metadata is not published for this release yet. Use View releases for manual downloads.'
        });
      } else {
        setSettingsFeedback({
          area: 'updates',
          type: 'error',
          text: result?.message || 'HollowRun could not check for updates.'
        });
      }
    } catch (error) {
      setSettingsFeedback({ area: 'updates', type: 'error', text: error.message });
    } finally {
      setSettingsPendingAction(null);
    }
  };

  const handleTestCrashReport = async () => {
    if (!window.hollowrun?.testReportsAvailable || !window.hollowrun.sendTestCrashReport) return;
    setSettingsPendingAction('test');
    setSettingsFeedback(null);
    try {
      const result = await window.hollowrun.sendTestCrashReport();
      setSettingsFeedback({
        type: 'success',
        text: `Test report sent${result?.eventId ? ` (event ${result.eventId})` : ''}.`
      });
    } catch (error) {
      setSettingsFeedback({ type: 'error', text: error.message });
    } finally {
      setSettingsPendingAction(null);
    }
  };

  const handleToggleAutoAcceptFriendInvites = async enabled => {
    setProfilePreferencesPending(true);
    setProfilePreferencesFeedback(null);
    try {
      const result = await requestJson('/profile-preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoAcceptFriendInvites: enabled === true })
      });
      setProfilePreferences(result.preferences || null);
      setProfilePreferencesFeedback({
        type: 'success',
        text: enabled
          ? 'Auto accept friend invites is on for this Steam account.'
          : 'Auto accept friend invites is off for this Steam account.'
      });
    } catch (error) {
      setProfilePreferencesFeedback({ type: 'error', text: error.message });
    } finally {
      setProfilePreferencesPending(false);
    }
  };

  const handleClearRecentlyAcceptedFriends = async () => {
    setProfilePreferencesPending(true);
    setProfilePreferencesFeedback(null);
    try {
      const result = await requestJson('/profile-preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clearRecentlyAcceptedFriends: true })
      });
      setProfilePreferences(result.preferences || null);
      setProfilePreferencesFeedback({
        type: 'success',
        text: 'Cleared the recently accepted list for this Steam account.'
      });
    } catch (error) {
      setProfilePreferencesFeedback({ type: 'error', text: error.message });
    } finally {
      setProfilePreferencesPending(false);
    }
  };

  // After launch loading, suppress wait/progress cursors for all background work.
  useEffect(() => {
    if (loading) {
      setAppReadyCursorMode(false);
      return undefined;
    }
    setAppReadyCursorMode(true);
    const interval = setInterval(clearBusyCursor, 100);
    return () => {
      clearInterval(interval);
      setAppReadyCursorMode(false);
    };
  }, [loading]);

  const fetchLibraryData = useCallback(async () => {
    try {
      setGames(await requestJson('/games'));
      setErrorMessage(previous => previous.startsWith('Failed to connect to the HollowRun backend:') ? '' : previous);
    } catch (err) {
      setErrorMessage(`Failed to connect to the HollowRun backend: ${err.message}`);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let startupLibraryRefresh = null;
    fetchData().finally(() => {
      if (!cancelled) startupLibraryRefresh = setTimeout(fetchLibraryData, 500);
    });
    const activityInterval = setInterval(fetchActivityData, 2000);
    const libraryInterval = setInterval(fetchLibraryData, LIBRARY_REFRESH_INTERVAL_MS);
    return () => {
      cancelled = true;
      if (startupLibraryRefresh) clearTimeout(startupLibraryRefresh);
      clearInterval(activityInterval);
      clearInterval(libraryInterval);
    };
  }, [fetchActivityData, fetchData, fetchLibraryData]);

  useEffect(() => {
    const timer = setInterval(() => {
      setSessions(prev => prev.map(s => ({ ...s, elapsedSeconds: s.elapsedSeconds + 1 })));
      setCurrentTime(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    setAvatarLoadFailed(false);
  }, [status?.activeUser?.avatarUrl]);

  useEffect(() => {
    setAvatarFrameLoadFailed(false);
  }, [status?.activeUser?.avatarFrameUrl]);

  useEffect(() => {
    setMiniBackgroundLoadFailed(false);
  }, [status?.activeUser?.miniProfileBackgroundUrl]);

  useEffect(() => {
    setMiniBackgroundVideoLoadFailed(false);
  }, [status?.activeUser?.miniProfileBackgroundVideoUrl]);

  useEffect(() => {
    setProfileWallpaperVideoLoadFailed(false);
  }, [status?.activeUser?.profileWallpaperVideoUrl]);

  useEffect(() => {
    if (!isProfileMenuOpen) return undefined;

    const closeOnOutsideClick = event => {
      if (!profileMenuRef.current?.contains(event.target)) setIsProfileMenuOpen(false);
    };
    const closeOnEscape = event => {
      if (event.key === 'Escape') setIsProfileMenuOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [isProfileMenuOpen]);

  const activeSteamId = status?.activeUser?.steamId;

  useEffect(() => {
    setFavoriteGames(/^7656\d{13}$/.test(String(activeSteamId || ''))
      ? readFavoriteGames(activeSteamId)
      : []);
    setSelectedAchievementGame(null);
    setAchievementSummary({ status: 'idle', data: null });
  }, [activeSteamId]);

  useEffect(() => {
    if (!activeSteamId) return;
    try {
      localStorage.setItem(`${FAVORITE_GAMES_STORAGE_PREFIX}.${activeSteamId}`, JSON.stringify(favoriteGames));
    } catch {
      // Favorites remain available for this session if storage is unavailable.
    }
  }, [favoriteGames, activeSteamId]);

  const loadAchievementSummary = async game => {
    setAchievementSummary({ status: 'loading', data: null });
    try {
      const result = await requestJson(`/achievements/${game.appid}`);
      setAchievementSummary({ status: 'ready', data: result });
    } catch {
      setAchievementSummary({ status: 'unavailable', data: null });
    }
  };

  const openAchievementGame = async game => {
    if (!game) return;
    setSelectedAchievementGame(game);
    if (!isAchievementEditMode) {
      setAchievementSummary({ status: 'idle', data: null });
      return;
    }
    await loadAchievementSummary(game);
  };

  const handleAchievementEditModeToggle = () => {
    const enteringEditMode = !isAchievementEditMode;
    setIsAchievementEditMode(enteringEditMode);
    if (enteringEditMode && selectedAchievementGame) {
      loadAchievementSummary(selectedAchievementGame);
    }
  };

  const toggleFavoriteGame = appId => {
    setFavoriteGames(previous => previous.includes(appId)
      ? previous.filter(id => id !== appId)
      : [...previous, appId]);
  };

  const handleAchievementStateChange = async (achievementId, action) => {
    if (!selectedAchievementGame || achievementPendingId) return;
    const label = action === 'unlock' ? 'unlock' : 'lock';
    if (!window.confirm(`Are you sure you want to ${label} this achievement in Steam?`)) return;
    setAchievementPendingId(achievementId);
    try {
      await requestJson(`/achievements/${selectedAchievementGame.appid}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ achievementId, action })
      });
      await openAchievementGame(selectedAchievementGame);
    } catch (error) {
      setErrorMessage(`Could not ${label} this achievement: ${error.message}`);
    } finally {
      setAchievementPendingId(null);
    }
  };

  const handleAllAchievementStates = async action => {
    if (!selectedAchievementGame || achievementBulkPending || achievementPendingId) return;
    const label = action === 'unlock' ? 'unlock every achievement' : 'lock every achievement';
    if (!window.confirm(`Are you sure you want to ${label} for ${getDisplayGameName(selectedAchievementGame)} in Steam?`)) return;
    setAchievementBulkPending(true);
    try {
      await requestJson(`/achievements/${selectedAchievementGame.appid}/all`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action })
      });
      await openAchievementGame(selectedAchievementGame);
    } catch (error) {
      setErrorMessage(`Could not ${action} all achievements: ${error.message}`);
    } finally {
      setAchievementBulkPending(false);
    }
  };

  const fetchCardDrops = useCallback(async ({ force = false, quiet = false } = {}) => {
    const steamId = String(activeSteamId || '');
    if (!/^7656\d{13}$/.test(steamId)) {
      setCardDrops({
        status: 'unavailable', games: [], incomplete: false, scannedPages: 0, totalPages: 0
      });
      return;
    }

    const requestId = ++cardScanRequestId.current;
    cardScanAbortController.current?.abort();
    const controller = new AbortController();
    cardScanAbortController.current = controller;
    if (!quiet) {
      setCardDrops(previous => ({
        ...previous,
        status: 'loading',
        games: previous.games,
        incomplete: true,
        scannedPages: 0,
        totalPages: 0
      }));
    }

    try {
      await streamCardDrops({
        force,
        signal: controller.signal,
        onUpdate: result => {
          if (requestId !== cardScanRequestId.current) return;
          const nextGames = normalizeCardDropGames(result.games);
          setCardDrops(previous => {
            let visibleGames = nextGames;
            if (result.progress === true && previous.games.length > 0) {
              const merged = new Map(previous.games.map(game => [game.appId, game]));
              nextGames.forEach(game => merged.set(game.appId, game));
              visibleGames = Array.from(merged.values());
            }
            return {
              status: result.progress === true ? 'loading' : 'ready',
              games: visibleGames,
              incomplete: result.incomplete === true,
              scannedPages: Number(result.scannedPages) || 0,
              totalPages: Number(result.totalPages) || 0
            };
          });
        }
      });
    } catch (error) {
      if (error.name !== 'AbortError' && requestId === cardScanRequestId.current) {
        setCardDrops({
          status: 'unavailable', games: [], incomplete: false, scannedPages: 0, totalPages: 0
        });
      }
    } finally {
      if (cardScanAbortController.current === controller) cardScanAbortController.current = null;
    }
  }, [activeSteamId]);

  const refreshCardDropGame = useCallback(async appId => {
    const normalizedAppId = Number(appId);
    if (!isUsableGameAppId(normalizedAppId)) return null;
    if (cardDropChecksInFlight.current.has(normalizedAppId)) return null;
    cardDropChecksInFlight.current.add(normalizedAppId);

    try {
      const result = await requestJson(`/card-drops/check/${normalizedAppId}`);
      if (String(result.steamId || '') !== String(activeSteamId || '')) return null;
      const dropsRemaining = Number(result.dropsRemaining);
      if (!Number.isSafeInteger(dropsRemaining) || dropsRemaining < 0) return null;

      setCardDrops(previous => {
        const games = new Map(previous.games.map(game => [game.appId, game]));
        if (dropsRemaining > 0) {
          games.set(normalizedAppId, { appId: normalizedAppId, dropsRemaining });
        } else {
          games.delete(normalizedAppId);
        }
        return { ...previous, games: Array.from(games.values()) };
      });
      return dropsRemaining;
    } catch {
      return null;
    } finally {
      cardDropChecksInFlight.current.delete(normalizedAppId);
    }
  }, [activeSteamId]);

  const handleRefreshCardDrops = useCallback(() => {
    if (cardDrops.status === 'loading' || !activeSteamId) return;
    fetchCardDrops({ force: true });
  }, [activeSteamId, cardDrops.status, fetchCardDrops]);

  useEffect(() => {
    setIsOverflowQueueActive(false);
    overflowQueueAdvancePending.current = false;
    setBulkQueueAppIds([]);
    setBulkQueueDropCounts({});
    if (!/^7656\d{13}$/.test(String(activeSteamId || ''))) {
      setQueuedGames([]);
      setQueueOwnerSteamId(null);
      return;
    }

    setQueuedGames(readStoredTaskQueue(activeSteamId));
    setQueueOwnerSteamId(activeSteamId);
  }, [activeSteamId]);

  useEffect(() => {
    cardScanRequestId.current += 1;
    cardScanAbortController.current?.abort();
    setCardDrops({
      status: 'idle', games: [], incomplete: false, scannedPages: 0, totalPages: 0
    });
  }, [activeSteamId]);

  useEffect(() => {
    if (!/^7656\d{13}$/.test(String(activeSteamId || ''))) return undefined;
    const bulkRefresh = isBulkQueueActive;
    fetchCardDrops({ force: bulkRefresh, quiet: bulkRefresh });
    const interval = setInterval(
      () => fetchCardDrops({ force: bulkRefresh, quiet: true }),
      bulkRefresh ? BULK_QUEUE_CARD_DROP_REFRESH_INTERVAL_MS : CARD_DROP_REFRESH_INTERVAL_MS
    );
    return () => {
      clearInterval(interval);
      cardScanAbortController.current?.abort();
    };
  }, [activeSteamId, fetchCardDrops, isBulkQueueActive]);

  useEffect(() => {
    const activeAppIds = new Set(sessions.map(session => session.appId));
    for (const appId of autoStopEligibleAppIds.current) {
      if (!activeAppIds.has(appId)) autoStopEligibleAppIds.current.delete(appId);
    }
  }, [sessions]);

  useEffect(() => {
    if (!queueOwnerSteamId || queueOwnerSteamId !== activeSteamId) return;
    try {
      localStorage.setItem(`${TASK_QUEUE_STORAGE_PREFIX}.${queueOwnerSteamId}`, JSON.stringify(queuedGames));
    } catch {
      // The in-memory queue remains usable if browser storage is unavailable.
    }
  }, [activeSteamId, queueOwnerSteamId, queuedGames]);

  useEffect(() => {
    const query = searchQuery.trim();
    const shouldResolveSteamNames = activeTab !== 'cards' && query.length >= 2 && !/^\d+$/.test(query);
    if (!shouldResolveSteamNames) {
      setStoreSearchResults([]);
      setIsStoreSearchPending(false);
      return undefined;
    }

    const controller = new AbortController();
    setStoreSearchResults([]);
    setIsStoreSearchPending(true);
    const timer = setTimeout(async () => {
      try {
        const response = await requestJson(`/search-steam-store?q=${encodeURIComponent(query)}`, {
          signal: controller.signal
        });
        setStoreSearchResults(Array.isArray(response.results) ? response.results : []);
      } catch (error) {
        if (error.name !== 'AbortError') setStoreSearchResults([]);
      } finally {
        if (!controller.signal.aborted) setIsStoreSearchPending(false);
      }
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [activeTab, searchQuery]);

  const handleProfileMenuToggle = () => {
    if (!isProfileMenuOpen) {
      setPresenceDraft(status?.customPresence?.text || '');
      setPresenceFeedback(null);
    }
    setIsProfileMenuOpen(previous => !previous);
  };

  const handleApplyPresence = async event => {
    event.preventDefault();
    const text = presenceDraft.trim().replace(/\s+/g, ' ');
    const byteLength = new TextEncoder().encode(text).length;
    if (!text || byteLength > 240) {
      setPresenceFeedback({ type: 'error', text: 'Use between 1 and 240 UTF-8 bytes.' });
      return;
    }

    setPresencePending(true);
    setPresenceFeedback(null);
    try {
      const result = await requestJson('/presence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text })
      });
      setPresenceDraft(result.text);
      setStatus(previous => previous ? {
        ...previous,
        customPresence: {
          ...(previous.customPresence || {}),
          text: result.text,
          active: true,
          hidden: result.hidden === true,
          configured: true,
          appliedSessions: result.appliedCount
        }
      } : previous);
      setPresenceFeedback({
        type: 'success',
        text: result.hidden
          ? 'Hidden ghost started. Friends & Chat should show this label within a few seconds.'
          : 'Ghost started, but Steam did not confirm that it is hidden.'
      });
    } catch (error) {
      setPresenceFeedback({ type: 'error', text: error.message });
    } finally {
      setPresencePending(false);
    }
  };

  const handleClearPresence = async () => {
    setPresencePending(true);
    setPresenceFeedback(null);
    try {
      await requestJson('/presence', { method: 'DELETE' });
      setPresenceDraft('');
      setStatus(previous => previous ? {
        ...previous,
        customPresence: {
          ...(previous.customPresence || {}),
          text: '',
          active: false,
          appliedSessions: 0
        }
      } : previous);
      setPresenceFeedback({ type: 'success', text: 'Hidden ghost stopped.' });
    } catch (error) {
      setPresenceFeedback({ type: 'error', text: error.message });
    } finally {
      setPresencePending(false);
    }
  };

  const handleSetupPresence = async () => {
    setPresencePending(true);
    setPresenceFeedback(null);
    try {
      const result = await requestJson('/presence/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true })
      });
      setStatus(previous => previous ? {
        ...previous,
        customPresence: {
          ...(previous.customPresence || {}),
          optedIn: true,
          debuggerReady: result.debuggerReady,
          restartRequired: result.restartRequired,
          canApply: result.debuggerReady
        }
      } : previous);
      setPresenceFeedback({
        type: result.restartRequired ? 'notice' : 'success',
        text: result.message
      });
    } catch (error) {
      setPresenceFeedback({ type: 'error', text: error.message });
    } finally {
      setPresencePending(false);
    }
  };

  const handleStartRun = async (appId, name) => {
    if (isAnyQueueActive || isQueueStarting) {
      setErrorMessage('Pause the card-drop queue before starting another game.');
      return false;
    }
    try {
      const response = await requestJson('/idle/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appid: appId, name }) });
      const result = response.results?.[0];
      if (!result?.success) throw new Error(result?.error || 'Steam worker failed to start');
      setQueuedGames(previous => previous.filter(game => game.appId !== appId));
      await Promise.all([fetchData(), refreshCardDropGame(appId)]);
      return true;
    } catch (err) {
      setErrorMessage(`Could not start AppID ${appId}: ${err.message}`);
      return false;
    }
  };

  const handleQueueGame = (game) => {
    const appId = Number(game?.appid);
    if (!Number.isInteger(appId) || appId <= 0) return;
    const cardGame = cardDrops.games.find(item => item.appId === appId);
    if (!cardGame) {
      setErrorMessage('Only games with card drops remaining can be queued.');
      return;
    }
    const name = hasPlaceholderGameName(game) ? `AppID ${appId}` : getDisplayGameName(game);

    setQueuedGames(previous => {
      if (previous.some(item => item.appId === appId)) return previous;
      return [...previous, { appId, name, dropsRemaining: cardGame.dropsRemaining }];
    });
  };

  const handleRemoveQueuedGame = (appId) => {
    setQueuedGames(previous => previous.filter(game => game.appId !== appId));
  };

  const pauseOverflowQueue = () => {
    setIsOverflowQueueActive(false);
    overflowQueueAdvancePending.current = false;
  };

  const removeBulkQueueRun = useCallback(appId => {
    setBulkQueueAppIds(previous => previous.filter(currentAppId => currentAppId !== appId));
    setBulkQueueDropCounts(previous => {
      const next = { ...previous };
      delete next[appId];
      return next;
    });
  }, []);

  const handleStopRun = async (appId) => {
    const shouldRefreshDrops = bulkQueueAppIds.includes(appId)
      || cardDrops.games.some(game => game.appId === appId);
    if (bulkQueueAppIds.includes(appId)) removeBulkQueueRun(appId);
    try {
      await requestJson('/idle/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appid: appId }) });
      await fetchData();
      if (shouldRefreshDrops) await refreshCardDropGame(appId);
    } catch (err) {
      setErrorMessage(`Could not stop AppID ${appId}: ${err.message}`);
    }
  };

  const handleStopAll = async () => {
    const knownCardAppIds = new Set(cardDrops.games.map(game => game.appId));
    bulkQueueAppIds.forEach(appId => knownCardAppIds.add(appId));
    const cardAppIdsToRefresh = sessions
      .map(session => session.appId)
      .filter(appId => knownCardAppIds.has(appId));
    pauseOverflowQueue();
    setBulkQueueAppIds([]);
    setBulkQueueDropCounts({});
    try {
      await requestJson('/idle/stop-all', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
      await fetchData();
      if (cardAppIdsToRefresh.length === 1) {
        await refreshCardDropGame(cardAppIdsToRefresh[0]);
      } else if (cardAppIdsToRefresh.length > 1) {
        await fetchCardDrops({ force: true, quiet: true });
      }
    } catch (err) {
      setErrorMessage(`Could not stop all sessions: ${err.message}`);
    }
  };

  const startAllQueuedGames = useCallback(async () => {
    if (queueStartInFlight.current) return false;
    if (sessions.length > 0 || isAnyQueueActive) {
      setErrorMessage('Stop all running games before starting every queued game.');
      return false;
    }

    const eligibleAppIds = new Set(cardDrops.games.map(game => game.appId));
    const reportedMaximum = Number.isSafeInteger(status?.maxIdleSessions)
      ? status.maxIdleSessions
      : MAX_CONCURRENT_CARD_GAMES;
    const maximumSessions = Math.min(MAX_CONCURRENT_CARD_GAMES, Math.max(1, reportedMaximum));
    const eligibleQueuedGames = queuedGames.filter(game => eligibleAppIds.has(game.appId));
    const gamesToStart = eligibleQueuedGames.slice(0, maximumSessions);
    if (gamesToStart.length === 0) return false;

    const keepQueueActive = isOverflowQueueActive || eligibleQueuedGames.length > maximumSessions;
    setIsOverflowQueueActive(keepQueueActive);
    overflowQueueAdvancePending.current = false;
    queueStartInFlight.current = true;
    setIsQueueStarting(true);

    try {
      const startResults = await Promise.all(gamesToStart.map(async game => {
        try {
          const response = await requestJson('/idle/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ appid: game.appId, name: game.name })
          });
          const result = response.results?.[0];
          return result?.success
            ? { success: true, game, session: result.session }
            : { success: false, game, error: result?.error || 'Steam worker failed to start' };
        } catch (error) {
          return { success: false, game, error: error.message };
        }
      }));
      const successful = startResults.filter(result => result.success);

      if (successful.length > 0) {
        if (keepQueueActive) overflowQueueAdvancePending.current = true;
        const startedAppIds = new Set(successful.map(({ game }) => game.appId));
        const currentCounts = new Map(cardDrops.games.map(game => [game.appId, game.dropsRemaining]));
        setQueuedGames(previous => previous.filter(game => !startedAppIds.has(game.appId)));
        setBulkQueueAppIds(successful.map(({ game }) => game.appId));
        setBulkQueueDropCounts(Object.fromEntries(successful.map(({ game }) => [
          game.appId,
          currentCounts.get(game.appId) ?? game.dropsRemaining ?? null
        ])));
        setSessions(previous => {
          const next = new Map(previous.map(session => [session.appId, session]));
          successful.forEach(({ session }) => {
            if (session?.appId) next.set(session.appId, session);
          });
          return Array.from(next.values());
        });
      } else {
        setIsOverflowQueueActive(false);
        overflowQueueAdvancePending.current = false;
      }

      const failed = startResults.filter(result => !result.success);
      if (failed.length > 0) {
        setErrorMessage(
          `${successful.length} queued game${successful.length === 1 ? '' : 's'} started; `
          + `${failed.length} failed and remain queued.`
        );
      }
      await fetchData();
      return successful.length > 0;
    } catch (error) {
      setErrorMessage(`Could not start the selected card-drop games: ${error.message}`);
      await fetchActivityData();
      return false;
    } finally {
      queueStartInFlight.current = false;
      setIsQueueStarting(false);
    }
  }, [
    cardDrops.games, fetchActivityData, fetchData, isAnyQueueActive,
    isOverflowQueueActive, queuedGames, sessions, status?.maxIdleSessions
  ]);

  const gamesByAppId = useMemo(() => new Map(games.installed.map(game => {
    const enriched = enrichedGameInfo[game.appid];
    return [game.appid, {
      ...game,
      ...(enriched?.name ? { name: enriched.name } : {}),
      ...(enriched?.headerImage ? { headerImage: enriched.headerImage } : {}),
      ...(enriched?.capsuleImage ? { capsuleImage: enriched.capsuleImage } : {}),
      metadataReady: Boolean(game.metadataReady || enriched?.metadataReady),
      type: game.source || 'installed'
    }];
  })), [enrichedGameInfo, games.installed]);
  const allGames = Array.from(gamesByAppId.values());
  const cardDropGames = useMemo(() => cardDrops.games.map(cardGame => {
    const libraryGame = gamesByAppId.get(cardGame.appId);
    if (libraryGame) return { ...libraryGame, cardDropsRemaining: cardGame.dropsRemaining };

    const enriched = enrichedGameInfo[cardGame.appId];
    return {
      appid: cardGame.appId,
      name: enriched?.name || `Steam App ${cardGame.appId}`,
      installed: false,
      source: 'cards',
      playtimeMinutes: 0,
      lastPlayed: 0,
      lastPlayedDate: null,
      headerImage: enriched?.headerImage || null,
      capsuleImage: enriched?.capsuleImage || null,
      metadataReady: Boolean(enriched?.metadataReady),
      type: 'cards',
      cardDropsRemaining: cardGame.dropsRemaining
    };
  }), [cardDrops.games, enrichedGameInfo, gamesByAppId]);
  const cardDropByAppId = useMemo(
    () => new Map(cardDropGames.map(game => [game.appid, game])),
    [cardDropGames]
  );
  const cardDropCountsByAppId = useMemo(
    () => new Map(cardDrops.games
      .filter(game => Number.isSafeInteger(game.dropsRemaining))
      .map(game => [game.appId, game.dropsRemaining])),
    [cardDrops.games]
  );
  const cardDropAppIds = useMemo(() => new Set(cardDropByAppId.keys()), [cardDropByAppId]);

  const activeSessionMap = useMemo(() => new Map(sessions.map(s => [s.appId, s])), [sessions]);
  const bulkQueueAppIdSet = useMemo(() => new Set(bulkQueueAppIds), [bulkQueueAppIds]);

  useEffect(() => {
    if (!autoStopCardDrops) return undefined;
    const appIds = manuallyRunningAppIdsKey
      .split(',')
      .map(Number)
      .filter(appId => isUsableGameAppId(appId));
    if (appIds.length === 0) return undefined;

    let cancelled = false;
    const refreshRunningGames = async () => {
      if (runningCardDropRefreshInFlight.current) return;
      runningCardDropRefreshInFlight.current = true;
      let nextIndex = 0;
      let stoppedAny = false;

      try {
        await Promise.all(Array.from(
          { length: Math.min(RUNNING_CARD_DROP_CHECK_CONCURRENCY, appIds.length) },
          async () => {
            while (!cancelled && nextIndex < appIds.length) {
              const appId = appIds[nextIndex];
              nextIndex += 1;
              const knownDropsRemaining = cardDropCountsByAppId.get(appId);
              const dropsRemaining = await refreshCardDropGame(appId);
              if (Number.isSafeInteger(dropsRemaining) && dropsRemaining > 0) {
                autoStopEligibleAppIds.current.add(appId);
                continue;
              }
              const hadCardDrops = (Number.isSafeInteger(knownDropsRemaining) && knownDropsRemaining > 0)
                || autoStopEligibleAppIds.current.has(appId);
              if (!autoStopCardDropsRef.current || dropsRemaining !== 0 || !hadCardDrops || autoStopRunsInFlight.current.has(appId)) continue;

              autoStopRunsInFlight.current.add(appId);
              try {
                await requestJson('/idle/stop', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ appid: appId })
                });
                stoppedAny = true;
              } catch (error) {
                setErrorMessage(`Could not auto-stop AppID ${appId}: ${error.message}`);
              } finally {
                autoStopRunsInFlight.current.delete(appId);
              }
            }
          }
        ));
        if (stoppedAny) await fetchActivityData();
      } finally {
        runningCardDropRefreshInFlight.current = false;
      }
    };

    refreshRunningGames();
    const interval = setInterval(refreshRunningGames, QUEUE_CARD_DROP_REFRESH_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [autoStopCardDrops, cardDropCountsByAppId, fetchActivityData, manuallyRunningAppIdsKey, refreshCardDropGame]);

  const pendingQueuedGames = queuedGames
    .filter(game => cardDropAppIds.has(game.appId) && !activeSessionMap.has(game.appId))
    .map(game => {
      const libraryGame = gamesByAppId.get(game.appId);
      const cardGame = cardDropByAppId.get(game.appId);
      return {
        ...game,
        name: libraryGame && !hasPlaceholderGameName(libraryGame)
          ? libraryGame.name
          : game.name,
        dropsRemaining: cardGame?.cardDropsRemaining ?? game.dropsRemaining
      };
    });
  const queuedAppIds = new Set(pendingQueuedGames.map(game => game.appId));

  useEffect(() => {
    if (cardDrops.status !== 'ready' || cardDrops.incomplete) return;
    setQueuedGames(previous => {
      const next = previous.filter(game => cardDropAppIds.has(game.appId));
      return next.length === previous.length ? previous : next;
    });
  }, [cardDrops.incomplete, cardDrops.status, cardDropAppIds]);

  useEffect(() => {
    if (!isBulkQueueActive || cardDrops.status !== 'ready') return;
    const latestCounts = new Map(cardDrops.games.map(game => [game.appId, game.dropsRemaining]));
    setBulkQueueDropCounts(previous => {
      const next = { ...previous };
      let changed = false;
      for (const appId of bulkQueueAppIds) {
        if (latestCounts.has(appId)) {
          const dropsRemaining = latestCounts.get(appId);
          if (Number.isSafeInteger(dropsRemaining) && next[appId] !== dropsRemaining) {
            next[appId] = dropsRemaining;
            changed = true;
          }
        } else if (!cardDrops.incomplete && next[appId] !== 0) {
          next[appId] = 0;
          changed = true;
        }
      }
      return changed ? next : previous;
    });
  }, [bulkQueueAppIds, cardDrops.games, cardDrops.incomplete, cardDrops.status, isBulkQueueActive]);

  useEffect(() => {
    if (!isBulkQueueActive) return undefined;

    let cancelled = false;
    let refreshInFlight = false;
    const refreshQueuedGames = async () => {
      if (refreshInFlight) return;
      refreshInFlight = true;
      let nextIndex = 0;

      try {
        await Promise.all(Array.from(
          { length: Math.min(RUNNING_CARD_DROP_CHECK_CONCURRENCY, bulkQueueAppIds.length) },
          async () => {
            while (!cancelled && nextIndex < bulkQueueAppIds.length) {
              const appId = bulkQueueAppIds[nextIndex];
              nextIndex += 1;
              const dropsRemaining = await refreshCardDropGame(appId);
              if (!cancelled && Number.isSafeInteger(dropsRemaining)) {
                setBulkQueueDropCounts(previous => (
                  previous[appId] === dropsRemaining
                    ? previous
                    : { ...previous, [appId]: dropsRemaining }
                ));
              }
            }
          }
        ));
      } finally {
        refreshInFlight = false;
      }
    };

    refreshQueuedGames();
    const interval = setInterval(refreshQueuedGames, BULK_QUEUE_CARD_DROP_REFRESH_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [bulkQueueAppIds, isBulkQueueActive, refreshCardDropGame]);

  useEffect(() => {
    if (!autoStopCardDrops || !isBulkQueueActive || isQueueStarting) return;
    const completedAppIds = bulkQueueAppIds.filter(appId => (
      bulkQueueDropCounts[appId] === 0
      && activeSessionMap.has(appId)
      && !bulkQueueStopsInFlight.current.has(appId)
    ));
    if (completedAppIds.length === 0) return;
    completedAppIds.forEach(appId => bulkQueueStopsInFlight.current.add(appId));

    const stopCompletedGames = async () => {
      const results = await Promise.all(completedAppIds.map(async appId => {
        try {
          await requestJson('/idle/stop', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ appid: appId })
          });
          return { appId, success: true };
        } catch (error) {
          return { appId, success: false, error: error.message };
        }
      }));
      const stoppedAppIds = new Set(results.filter(result => result.success).map(result => result.appId));
      if (stoppedAppIds.size > 0) {
        setBulkQueueAppIds(previous => previous.filter(appId => !stoppedAppIds.has(appId)));
        setBulkQueueDropCounts(previous => {
          const next = { ...previous };
          stoppedAppIds.forEach(appId => delete next[appId]);
          return next;
        });
      }
      const failed = results.filter(result => !result.success);
      if (failed.length > 0) {
        setErrorMessage(`Could not stop ${failed.length} completed card-drop game${failed.length === 1 ? '' : 's'}.`);
      }
      await fetchActivityData();
      completedAppIds.forEach(appId => bulkQueueStopsInFlight.current.delete(appId));
    };

    stopCompletedGames();
  }, [activeSessionMap, autoStopCardDrops, bulkQueueAppIds, bulkQueueDropCounts, fetchActivityData, isBulkQueueActive, isQueueStarting]);

  useEffect(() => {
    if (!isBulkQueueActive || isQueueStarting) return;
    const missingAppIds = bulkQueueAppIds.filter(appId => !activeSessionMap.has(appId));
    if (missingAppIds.length === 0) return;
    const missingSet = new Set(missingAppIds);
    setBulkQueueAppIds(previous => previous.filter(appId => !missingSet.has(appId)));
    setBulkQueueDropCounts(previous => {
      const next = { ...previous };
      missingAppIds.forEach(appId => delete next[appId]);
      return next;
    });
  }, [activeSessionMap, bulkQueueAppIds, isBulkQueueActive, isQueueStarting]);

  useEffect(() => {
    if (!isOverflowQueueActive || isQueueStarting || queueStartInFlight.current) return;
    if (sessions.length > 0 || isBulkQueueActive) return;
    if (pendingQueuedGames.length === 0) {
      setIsOverflowQueueActive(false);
      overflowQueueAdvancePending.current = false;
      return;
    }
    if (!overflowQueueAdvancePending.current) return;

    overflowQueueAdvancePending.current = false;
    startAllQueuedGames();
  }, [
    isBulkQueueActive, isOverflowQueueActive, isQueueStarting,
    pendingQueuedGames.length, sessions.length, startAllQueuedGames
  ]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const isSettingsView = activeTab === 'settings';
  const isProfileView = activeTab === 'profile';
  const isAchievementsView = activeTab === 'achievements';
  const normalizedAchievementQuery = achievementSearchQuery.trim().toLowerCase();
  const achievementGames = normalizedAchievementQuery
    ? allGames.filter(game => (
      String(game.name || '').toLowerCase().includes(normalizedAchievementQuery)
      || String(game.appid || '').includes(normalizedAchievementQuery)
    ))
    : allGames;
  const visibleAchievementGames = achievementGames;
  const isSearching = !isSettingsView && !isProfileView && !isAchievementsView && normalizedQuery.length > 0;
  const tabGames = activeTab === 'installed'
    ? allGames.filter(game => game.installed)
    : activeTab === 'cards'
      ? cardDropGames
    : activeTab === 'recent'
      ? allGames
        .filter(game => getLastPlayedTime(game) > 0)
        .sort((left, right) => getLastPlayedTime(right) - getLastPlayedTime(left))
        .slice(0, MAX_RECENT_GAMES)
    : activeTab === 'favorites'
      ? allGames.filter(game => favoriteGames.includes(game.appid))
      : allGames;
  const searchScopeGames = activeTab === 'cards' ? cardDropGames : allGames;
  const localSearchMatches = isSearching
    ? searchScopeGames.filter(game => (
      String(game.name || '').toLowerCase().includes(normalizedQuery)
      || String(game.appid || '').includes(normalizedQuery)
    ))
    : [];
  const globalSearchMatches = new Map(localSearchMatches.map(game => [game.appid, game]));
  if (isSearching) {
    for (const storeGame of storeSearchResults) {
      const localGame = gamesByAppId.get(storeGame.appid);
      if (localGame) {
        globalSearchMatches.set(storeGame.appid, {
          ...localGame,
          name: storeGame.name || localGame.name,
          headerImage: storeGame.headerImage || localGame.headerImage
        });
      }
    }
  }
  const filteredGames = isSearching ? Array.from(globalSearchMatches.values()) : tabGames;

  const gamePageSize = GAMES_PER_PAGE;
  const pageCount = Math.max(1, Math.ceil(filteredGames.length / gamePageSize));
  const safeGamePage = Math.min(gamePage, pageCount);
  const paginationItems = getPaginationItems(safeGamePage, pageCount);
  const pagedGames = filteredGames.slice((safeGamePage - 1) * gamePageSize, safeGamePage * gamePageSize);
  const pageStart = filteredGames.length === 0 ? 0 : (safeGamePage - 1) * gamePageSize + 1;
  const pageEnd = Math.min(filteredGames.length, safeGamePage * gamePageSize);

  useEffect(() => {
    setGamePage(1);
  }, [activeTab, searchQuery]);
  useEffect(() => {
    setGamePage(page => Math.min(page, pageCount));
  }, [pageCount]);

  const currentMetadataAppIds = pagedGames
    .filter(game => !game.metadataReady)
    .map(game => game.appid);
  const currentMetadataAppIdSet = new Set(currentMetadataAppIds);
  const neighbourStart = Math.max(0, (safeGamePage - 2) * gamePageSize);
  const neighbourEnd = Math.min(filteredGames.length, (safeGamePage + 1) * gamePageSize);
  const neighbourMetadataAppIds = filteredGames
    .slice(neighbourStart, neighbourEnd)
    .filter(game => !game.metadataReady && !currentMetadataAppIdSet.has(game.appid))
    .map(game => game.appid);
  // The achievement picker is not paginated, so repair local placeholder
  // names here as well. This is deliberately bounded to avoid turning an
  // achievement visit into a full-library Store API scan.
  const achievementMetadataAppIds = isAchievementsView
    ? allGames
      .filter(game => !game.metadataReady && !currentMetadataAppIdSet.has(game.appid))
      .slice(0, 24)
      .map(game => game.appid)
    : [];
  const currentMetadataKey = [...new Set([...currentMetadataAppIds, ...achievementMetadataAppIds])].join(',');
  const neighbourMetadataKey = neighbourMetadataAppIds.join(',');

  useEffect(() => {
    const enqueueMetadata = serializedAppIds => {
      const appids = serializedAppIds
        .split(',')
        .map(Number)
        .filter(appId => Number.isInteger(appId) && !enrichmentInFlight.current.has(appId));

      for (let index = 0; index < appids.length; index += METADATA_CHUNK_SIZE) {
        const chunk = appids.slice(index, index + METADATA_CHUNK_SIZE);
        chunk.forEach(appId => enrichmentInFlight.current.add(appId));

        requestJson('/enrich-games', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ appids: chunk })
        })
          .then(response => {
            if (!response.games || typeof response.games !== 'object') return;
            setEnrichedGameInfo(previous => ({ ...previous, ...response.games }));
          })
          .catch(() => {
            // Existing names and cover candidates remain available while offline.
          })
          .finally(() => {
            chunk.forEach(appId => enrichmentInFlight.current.delete(appId));
          });
      }
    };

    if (currentMetadataKey) enqueueMetadata(currentMetadataKey);
    const neighbourTimer = neighbourMetadataKey
      ? setTimeout(() => enqueueMetadata(neighbourMetadataKey), NEIGHBOUR_PREFETCH_DELAY_MS)
      : null;

    return () => {
      if (neighbourTimer) clearTimeout(neighbourTimer);
    };
  }, [currentMetadataKey, neighbourMetadataKey]);

  const stats = games.libraryStats || {};
  const pageTitle = isSearching
    ? 'Search Results'
    : ({
      installed: 'Installed Games',
      library: 'Library',
      cards: 'Games With Cards',
      recent: 'Recent Games',
      favorites: 'Favorite Games',
      achievements: 'Achievement Manager',
      profile: 'Profile',
      settings: 'Settings'
    }[activeTab] || 'Library');
  const cardEmptyMessage = cardDrops.status === 'loading'
    ? 'Checking the active Steam account for games with card drops remaining...'
    : cardDrops.status === 'unavailable'
      ? 'Card-drop information could not be loaded from the running Steam client.'
      : isSearching
        ? 'No games with card drops remaining match this search.'
        : 'No games have card drops remaining.';
  const showCardRetry = cardDrops.status === 'unavailable';
  const cardDropSummary = cardDrops.status === 'ready'
    ? `${filteredGames.length}${cardDrops.incomplete ? '+' : ''} games.`
    : cardDrops.status === 'unavailable'
      ? 'Unavailable.'
      : '';
  const isCardScanRunning = activeTab === 'cards' && cardDrops.status === 'loading';

  const isElectron = navigator.userAgent.includes('Electron');
  const profileWallpaperStyle = showProfileDecorations && status?.activeUser?.profileWallpaperUrl
    ? { '--profile-wallpaper-image': `url("${status.activeUser.profileWallpaperUrl}")` }
    : undefined;
  const profileWallpaperVideoUrl = showProfileDecorations
    ? status?.activeUser?.profileWallpaperVideoUrl || null
    : null;
  const profileWallpaperVideoType = status?.activeUser?.profileWallpaperVideoType || 'video/webm';
  const miniProfileBackgroundVideoUrl = showProfileDecorations
    ? status?.activeUser?.miniProfileBackgroundVideoUrl || null
    : null;
  const miniProfileBackgroundVideoType =
    status?.activeUser?.miniProfileBackgroundVideoType || 'video/webm';
  const presenceByteLength = new TextEncoder().encode(presenceDraft).length;
  const presenceStatus = status?.customPresence || {};
  const canApplyPresence = presenceStatus.canApply === true;
  const presenceSetupReady = presenceStatus.optedIn === true && presenceStatus.debuggerReady === true;

  return {
    status,
    games,
    sessions,
    autoStopCardDrops,
    setAutoStopCardDrops,
    activeTab,
    setActiveTab,
    achievementSearchQuery,
    setAchievementSearchQuery,
    isAchievementEditMode,
    selectedAchievementGame,
    achievementSummary,
    favoriteGames,
    achievementPendingId,
    achievementBulkPending,
    searchQuery,
    setSearchQuery,
    isStoreSearchPending,
    setGamePage,
    loading,
    errorMessage,
    setErrorMessage,
    appSettings,
    themeColor,
    isLightMode,
    showProfileDecorations,
    settingsPendingAction,
    settingsFeedback,
    profilePreferences,
    profilePreferencesPending,
    profilePreferencesFeedback,
    currentTime,
    avatarLoadFailed,
    setAvatarLoadFailed,
    avatarFrameLoadFailed,
    setAvatarFrameLoadFailed,
    miniBackgroundLoadFailed,
    setMiniBackgroundLoadFailed,
    miniBackgroundVideoLoadFailed,
    setMiniBackgroundVideoLoadFailed,
    profileWallpaperVideoLoadFailed,
    setProfileWallpaperVideoLoadFailed,
    isProfileMenuOpen,
    presenceDraft,
    setPresenceDraft,
    presencePending,
    presenceFeedback,
    setPresenceFeedback,
    isQueueStarting,
    isOverflowQueueActive,
    bulkQueueDropCounts,
    cardDrops,
    profileMenuRef,
    isBulkQueueActive,
    isAnyQueueActive,
    handleToggleAutomaticUpdates,
    handleThemeColorChange,
    handleResetThemeColor,
    handleLightModeChange,
    handleProfileDecorationsChange,
    handleToggleCrashReports,
    handleRestartApp,
    handleClearCache,
    handleCheckForUpdates,
    handleTestCrashReport,
    handleToggleAutoAcceptFriendInvites,
    handleClearRecentlyAcceptedFriends,
    activeSteamId,
    openAchievementGame,
    handleAchievementEditModeToggle,
    toggleFavoriteGame,
    handleAchievementStateChange,
    handleAllAchievementStates,
    handleRefreshCardDrops,
    handleProfileMenuToggle,
    handleApplyPresence,
    handleClearPresence,
    handleSetupPresence,
    handleStartRun,
    handleQueueGame,
    handleRemoveQueuedGame,
    handleStopRun,
    handleStopAll,
    pauseOverflowQueue,
    startAllQueuedGames,
    cardDropGames,
    cardDropCountsByAppId,
    activeSessionMap,
    bulkQueueAppIdSet,
    pendingQueuedGames,
    queuedAppIds,
    isSettingsView,
    isProfileView,
    isAchievementsView,
    visibleAchievementGames,
    isSearching,
    filteredGames,
    gamePageSize,
    pageCount,
    safeGamePage,
    paginationItems,
    pagedGames,
    pageStart,
    pageEnd,
    stats,
    pageTitle,
    cardEmptyMessage,
    showCardRetry,
    cardDropSummary,
    isCardScanRunning,
    isElectron,
    profileWallpaperStyle,
    profileWallpaperVideoUrl,
    profileWallpaperVideoType,
    miniProfileBackgroundVideoUrl,
    miniProfileBackgroundVideoType,
    presenceByteLength,
    presenceStatus,
    canApplyPresence,
    presenceSetupReady
  };
}
