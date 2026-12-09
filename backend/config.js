import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const backendDir = path.dirname(fileURLToPath(import.meta.url));

export function readAppVersion() {
  try {
    const rootPackage = JSON.parse(fs.readFileSync(path.join(backendDir, '..', 'package.json'), 'utf8'));
    return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(rootPackage?.version)
      ? rootPackage.version
      : '0.0.0';
  } catch (error) {
    return '0.0.0';
  }
}

export const APP_VERSION = readAppVersion();
export const HOST = '127.0.0.1';
export const PORT = 3824;
export const BASE_URL = `http://${HOST}:${PORT}`;
export const BACKEND_DIR = backendDir;
export const ROOT_DIR = path.join(backendDir, '..');
export const DIST_PATH = path.join(ROOT_DIR, 'frontend', 'dist');

const rawInstanceToken = process.env.HOLLOWRUN_INSTANCE_TOKEN || '';
export const INSTANCE_TOKEN = /^[a-f0-9]{64}$/.test(rawInstanceToken) ? rawInstanceToken : null;
export const IS_DESKTOP_RUNTIME = process.env.ELECTRON_APP === 'true';
export const ALLOWED_HOSTS = new Set([`${HOST}:${PORT}`]);
export const ALLOWED_ORIGINS = new Set([BASE_URL]);

export const USER_DATA_DIRECTORY = process.env.HOLLOWRUN_USER_DATA
  ? path.resolve(process.env.HOLLOWRUN_USER_DATA)
  : backendDir;
export const CACHE_DIRECTORY = process.env.HOLLOWRUN_USER_DATA
  ? path.join(USER_DATA_DIRECTORY, 'cache')
  : backendDir;
export const LEGACY_CACHE_FILE = path.join(backendDir, 'game_info_cache.json');
export const CACHE_FILE = path.join(CACHE_DIRECTORY, 'game-info.json');
export const OWNERSHIP_CACHE_FILE = path.join(CACHE_DIRECTORY, 'owned-library.json');
export const GHOST_CONFIG_FILE = path.join(USER_DATA_DIRECTORY, 'ghost-presence.json');
export const GHOST_RUNTIME_DIRECTORY = path.join(USER_DATA_DIRECTORY, 'runtime');
export const GHOST_HEARTBEAT_FILE = path.join(GHOST_RUNTIME_DIRECTORY, 'presence-ghost.heartbeat');
export const PROFILE_PREFERENCES_FILE = path.join(USER_DATA_DIRECTORY, 'profile-preferences.json');
export const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const GAME_INFO_CACHE_VERSION = 2;
export const MAX_METADATA_REQUESTS = 6;
export const CARD_DROP_CACHE_MAX_AGE_MS = 5 * 60 * 1000;
export const CARD_DROP_SCAN_TIMEOUT_MS = 2 * 60 * 1000;
export const CARD_DROP_STDOUT_LIMIT = 1024 * 1024;
export const ACHIEVEMENT_SUMMARY_TIMEOUT_MS = 30000;
export const ACHIEVEMENT_SUMMARY_STDOUT_LIMIT = 64 * 1024;
export const ACHIEVEMENT_ICON_STDOUT_LIMIT = 256 * 1024;
export const ACHIEVEMENT_ICON_CACHE_MAX_AGE_MS = 30 * 60 * 1000;
export const IDLE_WORKER_STDOUT_LIMIT = 64 * 1024;
export const IDLE_HELPER_STDOUT_LIMIT = 2 * 1024 * 1024;
export const IDLE_STOP_GRACE_MS = 4000;
export const FRIEND_INVITE_POLL_INTERVAL_MS = 5_000;
/** Floor so a mis-set 0/near-0 interval cannot keep a worker spawn (and wait cursor) running constantly. */
export const FRIEND_INVITE_POLL_MIN_INTERVAL_MS = 1_000;
export const FRIEND_INVITE_ACCEPT_TIMEOUT_MS = 45_000;
export const FRIEND_INVITE_STDOUT_LIMIT = 64 * 1024;
export const MAX_RECENT_ACCEPTED_FRIENDS = 25;

export function assertDesktopRuntime() {
  if (!IS_DESKTOP_RUNTIME || !INSTANCE_TOKEN) {
    throw new Error('HollowRun backend can only be started by the authenticated desktop application.');
  }
}
