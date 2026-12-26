const { app, BrowserWindow, dialog, ipcMain, net, screen, session, shell, utilityProcess } = require('electron');
const { autoUpdater } = require('electron-updater');
const { execFileSync, spawn } = require('node:child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const crypto = require('crypto');
const { getCrashReportingConfig } = require('./crash-reporting-config.cjs');
const {
  captureException,
  deactivateCrashReporting,
  initializeCrashReporting,
  isCrashReportingActive,
  isCrashReportingInitialized,
  sendTestReport
} = require('./crash-reporting.cjs');
const { readSettings, writeSettings } = require('./settings.cjs');
const { writeJsonAtomically } = require('./json-storage.cjs');
const { requestLocalJson } = require('./local-service-client.cjs');
const { getPortableRelaunchOptions } = require('./portable-relaunch.cjs');
const portableUpdater = require('./portable-updater.cjs');
const { hasDotnetDesktopRuntime, isSteamClientReady } = require('./startup-gate.cjs');
const {
  MIN_HEIGHT,
  MIN_WIDTH,
  fitWindowStateToDisplay,
  readWindowState,
  writeWindowState
} = require('./window-state.cjs');

const SERVER_URL = 'http://127.0.0.1:3824';
const GITHUB_REPOSITORY_URL = 'https://github.com/rwr97/hollowrun';
const HOME_PAGE_URL = 'https://rwr97.github.io/hollowrun/';
const RELEASES_URL = 'https://github.com/rwr97/hollowrun/releases';
const DOTNET_DOWNLOAD_URL = 'https://dotnet.microsoft.com/en-us/download/dotnet/10.0/runtime';
const GITHUB_API_URL = 'https://api.github.com/repos/rwr97/hollowrun';
const UPDATE_NOTICE_FILE = 'update-notice-pending.json';
const LOADING_PAGE_PATH = path.join(__dirname, 'loading.html');
const LOADING_PAGE_URL = pathToFileURL(LOADING_PAGE_PATH).href;
const SERVER_STARTUP_TIMEOUT_MS = 15000;
const SERVER_SHUTDOWN_TIMEOUT_MS = 8000;
const SERVER_RETRY_INTERVAL_MS = 150;
const DEFAULT_WINDOW_WIDTH = 1600;
const DEFAULT_WINDOW_HEIGHT = 900;
const DEFAULT_WINDOW_WORK_AREA_INSET = 48;
const MAX_FEEDBACK_ATTACHMENTS = 3;
const MAX_FEEDBACK_IMAGE_SIZE = 5 * 1024 * 1024;
const MAX_FEEDBACK_VIDEO_SIZE = 10 * 1024 * 1024;
const MAX_FEEDBACK_ATTACHMENT_TOTAL_SIZE = 10 * 1024 * 1024;
const MAX_FEEDBACK_VIDEO_DURATION_SECONDS = 15;
const MAX_FEEDBACK_SUBMISSIONS_PER_HOUR = 2;
const FEEDBACK_SUBMISSION_WINDOW_MS = 60 * 60 * 1000;
const FEEDBACK_ATTACHMENT_TYPES = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4'
});
const LEGACY_STEAM_COMMUNITY_PARTITION = 'persist:hollowrun-steam-community';
const LEGACY_STEAM_COMMUNITY_CLEANUP_MARKER = 'legacy-steam-community-cleared-v1';
const instanceToken = crypto.randomBytes(32).toString('hex');
let mainWindow;
let serverProcess;
let windowStateSaveTimer;
let backendReady = false;
let suppressBusyCursor = false;
let dotnetRuntimeRequired = false;
let backendExitCode = null;
let backendStderr = '';
let isQuitting = false;
let backendShutdownStarted = false;
let downloadedUpdateVersion = null;
let availableUpdateVersion = null;
let isUpdateDownloading = false;
let isUpdatePromptVisible = false;
let autoUpdaterConfigured = false;
let updateCheckPromise = null;
let portableUpdateCheckPromise = null;
let portableUpdateDownloadPromise = null;
let portableUpdateManifest = null;
let portableUpdateFilePath = null;
let portableUpdateStatePath = null;
let portableUpdateError = null;
let portableUpdateErrorShown = false;
let portableUpdateHandoffStarted = false;
let pendingAvailableVersion = null;
let pendingAvailableForce = false;
let activeAvailablePromptVersion = null;
let declinedAvailableVersion = null;
let updateDownloadRequested = false;
let updateErrorShown = false;
let updateReadyPromptPending = false;
let pendingInstalledNotice = null;
let startupState = {
  progress: 8,
  action: 'Preparing application window...'
};

app.setName('HollowRun');

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

const settingsFile = path.join(app.getPath('userData'), 'settings.json');
const feedbackRateLimitFile = path.join(app.getPath('userData'), 'feedback-rate-limit.json');
const crashReportingConfig = getCrashReportingConfig();
let feedbackSentryClient;
let feedbackSentryScope;
let appSettings = readSettings(settingsFile);

if (appSettings.diagnostics.autoSendCrashReports && crashReportingConfig.configured) {
  initializeCrashReporting({
    dsn: crashReportingConfig.dsn,
    release: `hollowrun@${app.getVersion()}`,
    environment: app.isPackaged ? 'production' : 'development'
  });
}

function getPublicSettings() {
  const reportingActive = isCrashReportingActive();
  const reportingInitialized = isCrashReportingInitialized();
  const autoSendCrashReports = appSettings.diagnostics.autoSendCrashReports;
  return {
    diagnostics: {
      autoSendCrashReports,
      reportingConfigured: crashReportingConfig.configured,
      reportingActive,
      restartRequired: crashReportingConfig.configured && (
        autoSendCrashReports ? !reportingActive : reportingInitialized
      )
    },
    updates: {
      automaticUpdates: appSettings.updates?.automaticUpdates !== false
    }
  };
}

ipcMain.handle('settings:get', () => getPublicSettings());
ipcMain.on('window:set-suppress-busy-cursor', (event, enabled) => {
  if (event.sender !== mainWindow?.webContents || typeof enabled !== 'boolean') return;
  suppressBusyCursor = enabled;
});

ipcMain.handle('window:set-light-mode', (event, enabled) => {
  if (event.sender !== mainWindow?.webContents) {
    throw new Error('Only the main window can change the title bar appearance.');
  }
  if (typeof enabled !== 'boolean') {
    throw new TypeError('Light mode must be a boolean.');
  }
  if (process.platform !== 'win32') return false;

  mainWindow.setTitleBarOverlay({
    color: enabled ? '#f8fafc' : '#030405',
    symbolColor: enabled ? '#202833' : '#f3f5f7',
    height: 28
  });
  return true;
});

ipcMain.handle('app:open-repository', () => shell.openExternal(GITHUB_REPOSITORY_URL));
ipcMain.handle('app:open-home-page', () => shell.openExternal(HOME_PAGE_URL));
ipcMain.handle('app:open-dotnet-download', () => shell.openExternal(DOTNET_DOWNLOAD_URL));
ipcMain.handle('app:quit', () => app.quit());

function getFeedbackSentryClient() {
  if (!crashReportingConfig.configured) {
    throw new Error('The feedback service is not configured.');
  }
  if (feedbackSentryClient) {
    return { Sentry: require('@sentry/electron/main'), client: feedbackSentryClient, scope: feedbackSentryScope };
  }

  const Sentry = require('@sentry/electron/main');
  const client = new Sentry.NodeClient({
    dsn: crashReportingConfig.dsn,
    release: `hollowrun@${app.getVersion()}`,
    environment: app.isPackaged ? 'production' : 'development',
    defaultIntegrations: false,
    integrations: [],
    transport: Sentry.makeElectronTransport,
    stackParser: Sentry.defaultStackParser,
    sendClientReports: false,
    sendDefaultPii: false,
    enableLogs: false,
    enableMetrics: false,
    maxBreadcrumbs: 0,
    includeServerName: false,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { request: false, response: false },
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      databaseQueryData: false,
      stackFrameVariables: false,
      frameContextLines: 0
    }
  });
  client.init();

  feedbackSentryClient = client;
  feedbackSentryScope = new Sentry.Scope();
  feedbackSentryScope.setClient(client);
  return { Sentry, client, scope: feedbackSentryScope };
}

function readMp4Box(data, offset, parentEnd) {
  if (offset + 8 > parentEnd) return null;

  let size = data.readUInt32BE(offset);
  const type = data.toString('ascii', offset + 4, offset + 8);
  let headerSize = 8;
  if (size === 1) {
    if (offset + 16 > parentEnd) return null;
    const extendedSize = data.readBigUInt64BE(offset + 8);
    if (extendedSize > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    size = Number(extendedSize);
    headerSize = 16;
  } else if (size === 0) {
    size = parentEnd - offset;
  }

  if (size < headerSize || offset + size > parentEnd) return null;
  return { type, payloadOffset: offset + headerSize, end: offset + size };
}

function getMp4DurationSeconds(data) {
  const firstBox = readMp4Box(data, 0, data.length);
  if (
    firstBox?.type !== 'ftyp'
    || firstBox.end - firstBox.payloadOffset < 8
  ) return null;

  let topLevelOffset = firstBox.end;
  let topLevelBoxCount = 0;
  while (topLevelOffset < data.length) {
    topLevelBoxCount += 1;
    if (topLevelBoxCount > 4096) return null;
    const topLevelBox = readMp4Box(data, topLevelOffset, data.length);
    if (!topLevelBox) return null;

    if (topLevelBox.type === 'moov') {
      let childOffset = topLevelBox.payloadOffset;
      let childBoxCount = 0;
      while (childOffset < topLevelBox.end) {
        childBoxCount += 1;
        if (childBoxCount > 4096) return null;
        const childBox = readMp4Box(data, childOffset, topLevelBox.end);
        if (!childBox) return null;
        if (childBox.type === 'mvhd') {
          const version = data[childBox.payloadOffset];
          let timescale;
          let duration;

          if (version === 0) {
            if (childBox.payloadOffset + 20 > childBox.end) return null;
            timescale = data.readUInt32BE(childBox.payloadOffset + 12);
            duration = data.readUInt32BE(childBox.payloadOffset + 16);
          } else if (version === 1) {
            if (childBox.payloadOffset + 32 > childBox.end) return null;
            timescale = data.readUInt32BE(childBox.payloadOffset + 20);
            const durationValue = data.readBigUInt64BE(childBox.payloadOffset + 24);
            if (durationValue > BigInt(Number.MAX_SAFE_INTEGER)) return null;
            duration = Number(durationValue);
          } else {
            return null;
          }

          return timescale > 0 ? duration / timescale : null;
        }
        childOffset = childBox.end;
      }
      return null;
    }

    topLevelOffset = topLevelBox.end;
  }
  return null;
}

function hasExpectedFeedbackAttachmentSignature(data, extension) {
  switch (extension) {
    case '.png':
      return data.length >= 57
        && data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
        && data.toString('ascii', 12, 16) === 'IHDR'
        && data.readUInt32BE(data.length - 12) === 0
        && data.toString('ascii', data.length - 8, data.length - 4) === 'IEND';
    case '.jpg':
    case '.jpeg':
      return data.length >= 4
        && data[0] === 0xff
        && data[1] === 0xd8
        && data[2] === 0xff
        && data[data.length - 2] === 0xff
        && data[data.length - 1] === 0xd9;
    case '.webp':
      return data.length >= 12
        && data.toString('ascii', 0, 4) === 'RIFF'
        && data.readUInt32LE(4) === data.length - 8
        && data.toString('ascii', 8, 12) === 'WEBP';
    case '.mp4':
      return Number.isFinite(getMp4DurationSeconds(data));
    default:
      return false;
  }
}

function normalizeFeedbackAttachments(rawAttachments) {
  if (rawAttachments == null) return [];
  if (!Array.isArray(rawAttachments)) throw new Error('Choose valid feedback attachments.');
  if (rawAttachments.length > MAX_FEEDBACK_ATTACHMENTS) {
    throw new Error(`Attach up to ${MAX_FEEDBACK_ATTACHMENTS} files.`);
  }

  let totalSize = 0;
  const attachments = rawAttachments.map(attachment => {
    if (typeof attachment?.filename !== 'string' || !(attachment.data instanceof Uint8Array)) {
      throw new Error('One of the feedback attachments could not be read.');
    }

    const filename = path.basename(attachment.filename.replaceAll('\\', '/'))
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .trim()
      .slice(0, 120);
    const extension = path.extname(filename).toLowerCase();
    const contentType = FEEDBACK_ATTACHMENT_TYPES[extension];
    if (!filename || !contentType) {
      throw new Error('Use PNG, JPG, WEBP images or MP4 video.');
    }

    const dataSize = attachment.data.byteLength;
    const maxSize = extension === '.mp4' ? MAX_FEEDBACK_VIDEO_SIZE : MAX_FEEDBACK_IMAGE_SIZE;
    if (dataSize === 0 || dataSize > maxSize) {
      throw new Error('Images must be 5 MB or less; MP4 videos must be 10 MB or less.');
    }
    totalSize += dataSize;
    const data = Buffer.from(attachment.data.buffer, attachment.data.byteOffset, dataSize);
    if (!hasExpectedFeedbackAttachmentSignature(data, extension)) {
      throw new Error('An attachment does not match its file type.');
    }
    if (extension === '.mp4') {
      const duration = getMp4DurationSeconds(data);
      if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_FEEDBACK_VIDEO_DURATION_SECONDS) {
        throw new Error('MP4 videos must be valid and 15 seconds or shorter.');
      }
    }

    return { filename, contentType, data };
  });

  if (totalSize > MAX_FEEDBACK_ATTACHMENT_TOTAL_SIZE) {
    throw new Error('Attachments must total 10 MB or less.');
  }
  return attachments;
}

function reserveFeedbackSubmission() {
  const now = Date.now();
  let timestamps = [];

  try {
    const stored = JSON.parse(fs.readFileSync(feedbackRateLimitFile, 'utf8'));
    if (stored?.version === 1 && Array.isArray(stored.timestamps)) {
      timestamps = stored.timestamps
        .filter(timestamp => Number.isSafeInteger(timestamp) && timestamp > now - FEEDBACK_SUBMISSION_WINDOW_MS && timestamp <= now)
        .sort((left, right) => left - right);
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      // A damaged local limit file should not prevent a user from sending feedback.
      timestamps = [];
    }
  }

  if (timestamps.length >= MAX_FEEDBACK_SUBMISSIONS_PER_HOUR) {
    const retryMinutes = Math.max(1, Math.ceil(
      (timestamps[0] + FEEDBACK_SUBMISSION_WINDOW_MS - now) / 60000
    ));
    throw new Error(`Feedback limit reached. Try again in ${retryMinutes} min.`);
  }

  timestamps.push(now);
  writeJsonAtomically(feedbackRateLimitFile, { version: 1, timestamps });
}

async function sendSentryFeedback(feedback) {
  const type = feedback?.type;
  if (type !== 'feature' && type !== 'bug') throw new Error('Choose a valid feedback type.');

  const title = typeof feedback?.title === 'string' ? feedback.title.trim().slice(0, 120) : '';
  const details = typeof feedback?.details === 'string' ? feedback.details.trim().slice(0, 600) : '';
  if (!title || !details) throw new Error('Add a title and details before sending.');
  const attachments = normalizeFeedbackAttachments(feedback?.attachments);

  const { Sentry, client, scope } = getFeedbackSentryClient();
  reserveFeedbackSubmission();
  return new Promise((resolve, reject) => {
    let eventId;
    let unsubscribe;
    const timeout = setTimeout(() => {
      unsubscribe?.();
      reject(new Error('Feedback delivery timed out. Check your internet connection and try again.'));
    }, 30000);

    unsubscribe = client.on('afterSendEvent', (event, response) => {
      if (event.event_id !== eventId) return;
      clearTimeout(timeout);
      unsubscribe?.();
      if (response?.statusCode >= 200 && response.statusCode < 300) {
        resolve({ sent: true });
      } else {
        reject(new Error('Sentry could not accept this feedback. Please try again later.'));
      }
    });

    try {
      eventId = Sentry.captureFeedback({
        message: `${type === 'bug' ? 'Bug report' : 'Feature request'}: ${title}\n\n${details}`,
        source: 'hollowrun-feedback-form',
        tags: { feedback_type: type }
      }, { attachments }, scope);
    } catch (error) {
      clearTimeout(timeout);
      unsubscribe?.();
      reject(error);
    }
  });
}

ipcMain.handle('feedback:submit', async (_event, feedback) => {
  try {
    await sendSentryFeedback(feedback);
    return { success: true };
  } catch (error) {
    return {
      success: false,
      message: error instanceof Error ? error.message : 'Could not send feedback. Please try again.'
    };
  }
});

ipcMain.handle('app:open-releases', () => shell.openExternal(RELEASES_URL));

ipcMain.handle('app:clear-cache-and-restart', async () => {
  await session.defaultSession.clearCache();
  await session.defaultSession.clearStorageData({
    storages: ['appcache', 'cache', 'shadercache', 'serviceworkers']
  });
  const appCacheDirectory = path.join(app.getPath('userData'), 'cache');
  await Promise.all([
    fs.promises.rm(path.join(appCacheDirectory, 'game-info.json'), { force: true }),
    fs.promises.rm(path.join(appCacheDirectory, 'owned-library.json'), { force: true })
  ]);

  const relaunchOptions = getPortableRelaunchOptions({
    isPackaged: app.isPackaged,
    platform: process.platform,
    environment: process.env
  });
  if (relaunchOptions) app.relaunch(relaunchOptions);
  else app.relaunch();
  setImmediate(() => app.quit());
  return true;
});

ipcMain.handle('app:check-for-updates', async () => {
  if (!app.isPackaged || process.platform !== 'win32') return { status: 'unsupported' };
  declinedAvailableVersion = null;
  if (isPortableBuild()) return checkForPortableUpdate({ interactive: true });
  if (!isAutoUpdateSupported()) return { status: 'unsupported' };
  if (downloadedUpdateVersion) {
    promptForDownloadedUpdate();
    return { status: 'downloaded', version: downloadedUpdateVersion };
  }
  if (isUpdateDownloading && availableUpdateVersion) {
    return { status: 'downloading', version: availableUpdateVersion };
  }

  try {
    const result = await requestUpdateCheck();
    if (!result) return { status: 'unsupported' };
    if (downloadedUpdateVersion) {
      promptForDownloadedUpdate();
      return { status: 'downloaded', version: downloadedUpdateVersion };
    }
    if (!result.isUpdateAvailable) {
      return { status: 'current', version: app.getVersion() };
    }

    const version = result.updateInfo?.version || availableUpdateVersion;
    if (version) {
      availableUpdateVersion = version;
      // Always surface the confirm dialog from Settings, even if the updater
      // event already ran while the window URL used a trailing slash.
      promptForAvailableUpdate(version, { force: true });
    }
    return {
      status: isUpdateDownloading ? 'downloading' : 'available',
      version
    };
  } catch (error) {
    return {
      status: 'error',
      message: error?.message || 'HollowRun could not check for updates.'
    };
  }
});

ipcMain.handle('settings:set-crash-reports', async (_event, enabled) => {
  if (typeof enabled !== 'boolean') throw new TypeError('Crash reporting preference must be a boolean.');
  if (enabled && !crashReportingConfig.configured) {
    throw new Error('Crash reporting is not configured in this build.');
  }

  appSettings = writeSettings(settingsFile, {
    ...appSettings,
    diagnostics: {
      ...appSettings.diagnostics,
      autoSendCrashReports: enabled
    }
  });
  if (!enabled) await deactivateCrashReporting();
  return getPublicSettings();
});

ipcMain.handle('settings:set-automatic-updates', async (_event, enabled) => {
  if (typeof enabled !== 'boolean') throw new TypeError('Automatic update preference must be a boolean.');

  appSettings = writeSettings(settingsFile, {
    ...appSettings,
    updates: {
      ...appSettings.updates,
      automaticUpdates: enabled
    }
  });
  if (enabled) startUpdateCheck();
  return getPublicSettings();
});

ipcMain.handle('app:restart', async () => {
  const relaunchOptions = getPortableRelaunchOptions({
    isPackaged: app.isPackaged,
    platform: process.platform,
    environment: process.env
  });
  if (relaunchOptions) app.relaunch(relaunchOptions);
  else app.relaunch();

  // Let the invoke response reach the renderer before beginning normal shutdown.
  setImmediate(() => app.quit());
  return true;
});

if (!app.isPackaged) {
  ipcMain.handle('crash-reporting:test', async () => ({
    eventId: await sendTestReport()
  }));
}

function isHollowRunAppContentUrl(url) {
  // Electron may report the loaded app URL with or without a trailing slash.
  return url === SERVER_URL || url === `${SERVER_URL}/`;
}

function promptForDownloadedUpdate() {
  if (!downloadedUpdateVersion) return;
  if (isUpdatePromptVisible) {
    updateReadyPromptPending = true;
    return;
  }
  if (!backendReady || !mainWindow || mainWindow.isDestroyed()) return;

  if (!isHollowRunAppContentUrl(mainWindow.webContents.getURL())) {
    mainWindow.webContents.once('did-finish-load', promptForDownloadedUpdate);
    return;
  }

  isUpdatePromptVisible = true;
  const version = downloadedUpdateVersion;
  const portableBuild = isPortableBuild();
  dialog.showMessageBox(mainWindow, {
    type: 'info',
    title: 'HollowRun Update Ready',
    message: `HollowRun ${version} is downloaded and waiting for you.`,
    detail: portableBuild
      ? 'Restart now to replace the portable executable. Later keeps the version you are using. HollowRun does not install an update when it closes.'
      : 'Restart now to install it. Later keeps the version you are using. HollowRun does not install an update when it closes.',
    buttons: ['Restart now', 'Later'],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  }).then(({ response }) => {
    if (response !== 0) return;
    if (!portableBuild) {
      recordPendingUpdateNotice(version);
      autoUpdater.quitAndInstall();
      return;
    }
    recordPendingUpdateNotice(version);
    return startPortableUpdateHandoff()
      .then(() => app.quit())
      .catch(async (error) => {
        await dialog.showMessageBox(mainWindow, {
          type: 'error',
          title: 'HollowRun Update Failed',
          message: 'HollowRun could not start the portable update helper.',
          detail: error.message,
          buttons: ['Close'],
          defaultId: 0,
          cancelId: 0,
          noLink: true
        });
      });
  }).catch((error) => {
    console.error(`Could not show the update prompt: ${error.message}`);
  }).finally(() => {
    isUpdatePromptVisible = false;
    flushQueuedUpdatePrompt();
  });
}

function automaticUpdatesEnabled() {
  return appSettings.updates?.automaticUpdates !== false;
}

function flushQueuedUpdatePrompt() {
  if (pendingInstalledNotice) {
    presentInstalledUpdateNotice();
    return;
  }
  if (updateReadyPromptPending) {
    updateReadyPromptPending = false;
    promptForDownloadedUpdate();
    return;
  }

  if (!pendingAvailableVersion || pendingAvailableVersion === activeAvailablePromptVersion) return;
  const version = pendingAvailableVersion;
  const force = pendingAvailableForce;
  pendingAvailableVersion = null;
  pendingAvailableForce = false;
  promptForAvailableUpdate(version, { force });
}

function promptForAvailableUpdate(version, { force = false } = {}) {
  if (!version) return;
  if (downloadedUpdateVersion === version) {
    promptForDownloadedUpdate();
    return;
  }
  if (isUpdateDownloading && availableUpdateVersion === version) return;
  if (!force && declinedAvailableVersion === version) return;

  if (isUpdatePromptVisible || !backendReady || !mainWindow || mainWindow.isDestroyed()) {
    pendingAvailableVersion = version;
    pendingAvailableForce = force;
    return;
  }

  if (!isHollowRunAppContentUrl(mainWindow.webContents.getURL())) {
    pendingAvailableVersion = version;
    pendingAvailableForce = force;
    mainWindow.webContents.once('did-finish-load', () => {
      const queuedVersion = pendingAvailableVersion;
      const queuedForce = pendingAvailableForce;
      pendingAvailableVersion = null;
      pendingAvailableForce = false;
      promptForAvailableUpdate(queuedVersion, { force: queuedForce });
    });
    return;
  }

  pendingAvailableVersion = null;
  pendingAvailableForce = false;
  isUpdatePromptVisible = true;
  activeAvailablePromptVersion = version;
  dialog.showMessageBox(mainWindow, {
    type: 'info',
    title: 'HollowRun Update Available',
    message: `HollowRun ${version} is available.`,
    detail: 'Update now downloads it. HollowRun asks again before installing, and closing the app does not install the update.',
    buttons: ['Update now', 'Later', 'View release'],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  }).then(({ response }) => {
    if (response === 2) {
      declinedAvailableVersion = version;
      return shell.openExternal(`${RELEASES_URL}/tag/${encodeURIComponent(version)}`);
    }
    if (response !== 0) {
      declinedAvailableVersion = version;
      return undefined;
    }
    declinedAvailableVersion = null;
    return startConfirmedUpdateDownload(version);
  }).catch((error) => {
    console.error(`Could not show the update prompt: ${error.message}`);
  }).finally(() => {
    isUpdatePromptVisible = false;
    flushQueuedUpdatePrompt();
  });
}

function startConfirmedUpdateDownload(version) {
  availableUpdateVersion = version;
  if (isPortableBuild()) {
    if (!portableUpdateManifest || portableUpdateManifest.version !== version) return;
    beginPortableDownload(portableUpdateManifest);
    return;
  }
  if (!isAutoUpdateSupported() || isUpdateDownloading) return;

  configureAutoUpdater();
  updateErrorShown = false;
  updateDownloadRequested = true;
  isUpdateDownloading = true;
  autoUpdater.downloadUpdate().catch((error) => {
    isUpdateDownloading = false;
    updateDownloadRequested = false;
    showConfirmedUpdateError(error);
  });
}

function showConfirmedUpdateError(error) {
  if (updateErrorShown || !backendReady || !mainWindow || mainWindow.isDestroyed()) return;
  updateErrorShown = true;
  const detail = error?.message || 'HollowRun could not download the update.';
  dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: 'HollowRun Update Failed',
    message: 'HollowRun could not download the update.',
    detail: `${detail}\n\nYou can retry from Settings or use View releases.`,
    buttons: ['Close', 'View releases'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  }).then(({ response }) => {
    if (response === 1) shell.openExternal(RELEASES_URL);
  }).catch((dialogError) => {
    console.error(`Could not show the update error: ${dialogError.message}`);
  });
}

function isPortableBuild() {
  return Boolean(getPortableRelaunchOptions({
    isPackaged: app.isPackaged,
    platform: process.platform,
    environment: process.env
  }));
}

function isAutoUpdateSupported() {
  return app.isPackaged
    && process.platform === 'win32'
    && !isPortableBuild();
}

function configureAutoUpdater() {
  if (!isAutoUpdateSupported() || autoUpdaterConfigured) return false;

  autoUpdaterConfigured = true;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.on('update-available', (info) => {
    availableUpdateVersion = info.version;
    isUpdateDownloading = false;
    console.log(`HollowRun ${info.version} is available.`);
    promptForAvailableUpdate(info.version);
  });
  autoUpdater.on('update-not-available', () => {
    availableUpdateVersion = null;
    isUpdateDownloading = false;
    console.log('HollowRun is up to date.');
  });
  autoUpdater.on('update-downloaded', (info) => {
    downloadedUpdateVersion = info.version;
    isUpdateDownloading = false;
    updateDownloadRequested = false;
    promptForDownloadedUpdate();
  });
  autoUpdater.on('error', (error) => {
    isUpdateDownloading = false;
    console.warn(`HollowRun update check failed: ${error.message}`);
    if (!updateDownloadRequested) return;
    updateDownloadRequested = false;
    showConfirmedUpdateError(error);
  });

  return true;
}

function requestUpdateCheck() {
  if (!isAutoUpdateSupported()) return Promise.resolve(null);
  configureAutoUpdater();
  if (updateCheckPromise) return updateCheckPromise;

  updateCheckPromise = autoUpdater.checkForUpdates();
  const currentCheck = updateCheckPromise;
  currentCheck.then(
    () => {
      if (updateCheckPromise === currentCheck) updateCheckPromise = null;
    },
    () => {
      if (updateCheckPromise === currentCheck) updateCheckPromise = null;
    }
  );
  return currentCheck;
}

function beginPortableDownload(manifest) {
  if (!manifest || portableUpdateDownloadPromise) return;
  const userDataPath = app.getPath('userData');
  const fetchImpl = (url, options) => net.fetch(url, options);
  isUpdateDownloading = true;
  portableUpdateError = null;
  portableUpdateErrorShown = false;
  portableUpdateDownloadPromise = portableUpdater.downloadPortableUpdate(
    manifest,
    userDataPath,
    fetchImpl
  ).then((downloaded) => {
    portableUpdateFilePath = downloaded.updateFilePath;
    portableUpdateStatePath = downloaded.pendingFilePath;
    downloadedUpdateVersion = manifest.version;
    isUpdateDownloading = false;
    portableUpdateError = null;
    promptForDownloadedUpdate();
  }).catch((error) => {
    isUpdateDownloading = false;
    portableUpdateError = error;
    portableUpdateManifest = null;
    availableUpdateVersion = null;
    console.warn(`HollowRun portable update download failed: ${error.message}`);
    showPortableUpdateDownloadError();
  }).finally(() => {
    portableUpdateDownloadPromise = null;
  });
}

async function checkForPortableUpdate({ interactive = false } = {}) {
  if (!isPortableBuild()) return { status: 'unsupported' };
  if (downloadedUpdateVersion && portableUpdateFilePath) {
    promptForDownloadedUpdate();
    return { status: 'downloaded', version: downloadedUpdateVersion };
  }
  if (portableUpdateDownloadPromise && portableUpdateManifest) {
    return { status: 'downloading', version: portableUpdateManifest.version };
  }
  if (portableUpdateCheckPromise) {
    try {
      return await portableUpdateCheckPromise;
    } catch (error) {
      return {
        status: 'error',
        message: error?.message || 'HollowRun could not check for portable updates.'
      };
    }
  }

  const currentCheck = (async () => {
    const userDataPath = app.getPath('userData');
    const pending = await portableUpdater.loadPendingPortableUpdate(userDataPath, app.getVersion());
    if (pending) {
      portableUpdateManifest = pending.manifest;
      portableUpdateFilePath = pending.updateFilePath;
      portableUpdateStatePath = pending.pendingFilePath;
      downloadedUpdateVersion = pending.manifest.version;
      promptForDownloadedUpdate();
      return { status: 'downloaded', version: downloadedUpdateVersion };
    }

    const fetchImpl = (url, options) => net.fetch(url, options);
    const result = await portableUpdater.fetchLatestPortableUpdate(app.getVersion(), fetchImpl);
    if (result.status === 'current' || result.status === 'unavailable') return result;

    portableUpdateManifest = result.manifest;
    availableUpdateVersion = result.manifest.version;
    promptForAvailableUpdate(result.manifest.version, { force: interactive });
    return { status: 'available', version: result.manifest.version };
  })();

  portableUpdateCheckPromise = currentCheck;
  try {
    return await currentCheck;
  } catch (error) {
    return {
      status: 'error',
      message: error?.message || 'HollowRun could not check for portable updates.'
    };
  } finally {
    if (portableUpdateCheckPromise === currentCheck) portableUpdateCheckPromise = null;
  }
}

function showPortableUpdateDownloadError() {
  if (
    !portableUpdateError
    || portableUpdateErrorShown
    || !backendReady
    || !mainWindow
    || mainWindow.isDestroyed()
  ) return;

  portableUpdateErrorShown = true;
  dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: 'Portable Update Failed',
    message: 'HollowRun could not download the portable update.',
    detail: `${portableUpdateError.message}\n\nYou can retry from Settings or use View releases.`,
    buttons: ['Close', 'View releases'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  }).then(({ response }) => {
    if (response === 1) shell.openExternal(RELEASES_URL);
  }).catch((error) => {
    console.error(`Could not show the portable update error: ${error.message}`);
  });
}

function startPortableUpdateHandoff() {
  if (portableUpdateHandoffStarted) return Promise.resolve();
  if (!isPortableBuild() || !portableUpdateManifest || !portableUpdateFilePath || !portableUpdateStatePath) {
    return Promise.reject(new Error('The portable update is not ready to install.'));
  }

  const targetPath = getPortableRelaunchOptions({
    isPackaged: app.isPackaged,
    platform: process.platform,
    environment: process.env
  })?.execPath;
  if (!targetPath) return Promise.reject(new Error('The portable executable path is unavailable.'));

  const helperSource = path.join(process.resourcesPath, 'HollowRun.PortableUpdater.exe');
  if (!fs.existsSync(helperSource)) {
    return Promise.reject(new Error('The portable update helper is missing from this build.'));
  }

  const helperPath = path.join(app.getPath('userData'), `portable-updater-${app.getVersion()}.exe`);
  fs.copyFileSync(helperSource, helperPath);
  const installedMarkerPath = path.join(app.getPath('userData'), 'portable-update-installed.txt');
  const helperArguments = [
    '--apply-portable-update',
    '--parent-process-id', String(process.ppid),
    '--target', targetPath,
    '--staged-update', portableUpdateFilePath,
    '--pending-file', portableUpdateStatePath,
    '--installed-marker', installedMarkerPath,
    '--hash-algorithm', portableUpdateManifest.hashAlgorithm,
    '--checksum', portableUpdateManifest.sha512 || portableUpdateManifest.sha256,
    '--version', portableUpdateManifest.version
  ];

  let helperProcess;
  try {
    helperProcess = spawn(helperPath, helperArguments, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
  } catch (error) {
    return Promise.reject(error);
  }

  portableUpdateHandoffStarted = true;
  return new Promise((resolve, reject) => {
    helperProcess.once('spawn', () => {
      helperProcess.unref();
      resolve();
    });
    helperProcess.once('error', (error) => {
      portableUpdateHandoffStarted = false;
      reject(error);
    });
  });
}

function cleanupSuccessfulPortableUpdate() {
  if (!isPortableBuild()) return;
  const targetPath = getPortableRelaunchOptions({
    isPackaged: app.isPackaged,
    platform: process.platform,
    environment: process.env
  })?.execPath;
  if (!targetPath) return;

  const markerPath = path.join(app.getPath('userData'), 'portable-update-installed.txt');
  try {
    const installedVersion = fs.readFileSync(markerPath, 'utf8').trim();
    if (installedVersion !== app.getVersion()) return;
    recordPendingUpdateNotice(installedVersion);
    fs.rmSync(`${targetPath}.previous`, { force: true });
    fs.rmSync(markerPath, { force: true });
  } catch {
    // The marker is created only when the portable helper applies an update.
  }
}

function recordPendingUpdateNotice(version) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(String(version || ''))) return;
  try {
    fs.writeFileSync(
      path.join(app.getPath('userData'), UPDATE_NOTICE_FILE),
      `${JSON.stringify({ version }, null, 2)}\n`,
      'utf8'
    );
  } catch (error) {
    console.warn(`Could not save the update notice: ${error.message}`);
  }
}

async function showUpdateReleaseNotice() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!isHollowRunAppContentUrl(mainWindow.webContents.getURL())) {
    mainWindow.webContents.once('did-finish-load', showUpdateReleaseNotice);
    return;
  }

  const noticePath = path.join(app.getPath('userData'), UPDATE_NOTICE_FILE);
  let notice;
  try {
    notice = JSON.parse(fs.readFileSync(noticePath, 'utf8'));
    fs.rmSync(noticePath, { force: true });
  } catch {
    return;
  }
  const version = String(notice?.version || '');
  if (version !== app.getVersion()) return;

  let releaseDescription = 'No release description was provided for this version.';
  for (const tag of [version, `v${version}`]) {
    try {
      const response = await net.fetch(`${GITHUB_API_URL}/releases/tags/${encodeURIComponent(tag)}`, {
        cache: 'no-store',
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': `HollowRun/${version}` },
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) continue;
      const release = await response.json();
      const body = String(release.body || '').trim();
      if (body) releaseDescription = body.slice(0, 6000);
      break;
    } catch {
      // The version notice remains useful even when GitHub is unavailable.
    }
  }

  pendingInstalledNotice = { version, releaseDescription };
  presentInstalledUpdateNotice();
}

function presentInstalledUpdateNotice() {
  if (!pendingInstalledNotice || isUpdatePromptVisible || !mainWindow || mainWindow.isDestroyed()) return;
  if (!isHollowRunAppContentUrl(mainWindow.webContents.getURL())) {
    mainWindow.webContents.once('did-finish-load', presentInstalledUpdateNotice);
    return;
  }

  const notice = pendingInstalledNotice;
  pendingInstalledNotice = null;
  isUpdatePromptVisible = true;
  dialog.showMessageBox(mainWindow, {
    type: 'info',
    title: 'HollowRun Updated',
    message: `HollowRun ${notice.version} is now installed.`,
    detail: notice.releaseDescription,
    buttons: ['View release', 'Close'],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  }).then(({ response }) => {
    if (response === 0) shell.openExternal(`${RELEASES_URL}/tag/${encodeURIComponent(notice.version)}`);
  }).catch(error => {
    console.error(`Could not show the update notice: ${error.message}`);
  }).finally(() => {
    isUpdatePromptVisible = false;
    flushQueuedUpdatePrompt();
  });
}

function startUpdateCheck() {
  if (!automaticUpdatesEnabled()) return;
  if (isPortableBuild()) {
    checkForPortableUpdate().catch((error) => {
      console.warn(`HollowRun portable update check failed: ${error.message}`);
    });
    return;
  }
  if (!isAutoUpdateSupported()) return;
  requestUpdateCheck().catch(() => {});
}

async function clearLegacySteamCommunitySession() {
  const markerPath = path.join(app.getPath('userData'), LEGACY_STEAM_COMMUNITY_CLEANUP_MARKER);
  if (fs.existsSync(markerPath)) return;

  const legacySession = session.fromPartition(LEGACY_STEAM_COMMUNITY_PARTITION);
  await Promise.all([
    legacySession.clearStorageData(),
    legacySession.clearCache()
  ]);
  fs.writeFileSync(markerPath, '', { flag: 'a' });
}

function scheduleLegacySteamCommunityCleanup() {
  const timer = setTimeout(() => {
    clearLegacySteamCommunitySession().catch(() => {});
  }, 5000);
  timer.unref?.();
}

function getDefaultWindowBounds() {
  const { workArea } = screen.getPrimaryDisplay();
  const width = Math.max(
    MIN_WIDTH,
    Math.min(DEFAULT_WINDOW_WIDTH, workArea.width - DEFAULT_WINDOW_WORK_AREA_INSET)
  );
  const height = Math.max(
    MIN_HEIGHT,
    Math.min(DEFAULT_WINDOW_HEIGHT, workArea.height - DEFAULT_WINDOW_WORK_AREA_INSET)
  );

  return {
    x: workArea.x + Math.max(0, Math.round((workArea.width - width) / 2)),
    y: workArea.y + Math.max(0, Math.round((workArea.height - height) / 2)),
    width,
    height
  };
}

function publishStartupProgress() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const currentUrl = mainWindow.webContents.getURL();
  if (currentUrl !== LOADING_PAGE_URL && !currentUrl.startsWith(`${LOADING_PAGE_URL}?`)) return;
  mainWindow.webContents.send('startup-progress', startupState);
  if (dotnetRuntimeRequired) mainWindow.webContents.send('dotnet-runtime-required');
}

function updateStartupProgress(progress, action) {
  startupState = {
    progress: Math.max(0, Math.min(100, Math.round(progress))),
    action
  };
  publishStartupProgress();
}

const checkServer = async () => Boolean(await requestLocalJson(
  `${SERVER_URL}/api/health`,
  instanceToken,
  { timeoutMs: 750 }
));

const waitForServer = async () => {
  const startedAt = Date.now();
  const deadline = Date.now() + SERVER_STARTUP_TIMEOUT_MS;
  updateStartupProgress(34, 'Waiting for local services...');

  do {
    if (backendExitCode !== null) return false;
    if (await checkServer()) {
      updateStartupProgress(78, 'Local services are ready.');
      return true;
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const elapsedRatio = (Date.now() - startedAt) / SERVER_STARTUP_TIMEOUT_MS;
    updateStartupProgress(34 + Math.min(40, Math.floor(elapsedRatio * 40)), 'Waiting for local services...');
    await new Promise(resolve => setTimeout(resolve, Math.min(SERVER_RETRY_INTERVAL_MS, remaining)));
  } while (Date.now() < deadline);

  return false;
};

const getBackendStatus = () => requestLocalJson(
  `${SERVER_URL}/api/status`,
  instanceToken
);

async function showSteamClientRequired(status) {
  const steamWasFound = status?.steamInstalled === true;
  await dialog.showMessageBox({
    type: 'warning',
    title: 'Steam Client Required',
    message: steamWasFound
      ? 'Steam Client must be running and signed in before HollowRun can start.'
      : 'Steam could not be found on this computer.',
    detail: steamWasFound
      ? 'Open Steam, sign in to your account, then start HollowRun again.'
      : 'Install Steam or repair its installation, then start HollowRun again.',
    buttons: ['Close HollowRun'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  });
}

async function showBackendStartupFailure() {
  const portIsOccupied = /\bEADDRINUSE\b/.test(backendStderr);
  const detail = portIsOccupied
    ? 'Another HollowRun background process is already using local port 3824. Close any remaining HollowRun or Node process in Task Manager, then start HollowRun again.'
    : backendExitCode !== null
      ? `The local service exited unexpectedly (code ${backendExitCode}). Restart HollowRun and check whether security software blocked one of its processes.`
      : 'The local service did not respond within 15 seconds. Restart HollowRun and check whether security software blocked one of its processes.';

  await dialog.showMessageBox(mainWindow, {
    type: 'error',
    title: 'HollowRun Startup Failed',
    message: 'HollowRun could not start its local service.',
    detail,
    buttons: ['Close HollowRun'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  });
}

function isAllowedNavigation(url) {
  return url === SERVER_URL
    || url === `${SERVER_URL}/`
    || url === LOADING_PAGE_URL
    || url.startsWith(`${LOADING_PAGE_URL}?`);
}

function loadWindowContent() {
  if (!mainWindow || mainWindow.isDestroyed()) return;

  const load = backendReady
    ? mainWindow.loadURL(SERVER_URL)
    : mainWindow.loadFile(LOADING_PAGE_PATH);

  load.catch((error) => {
    if (error?.code !== 'ERR_ABORTED' && error?.errno !== -3) {
      console.error(`Could not load the HollowRun window: ${error.message}`);
      captureException(error, { component: 'window-load' });
    }
  });
}

function createWindow() {
  const stateFile = path.join(app.getPath('userData'), 'window-state.json');
  const savedState = readWindowState(stateFile);
  const restoredState = savedState ? fitWindowStateToDisplay(savedState, screen) : null;
  const shouldMaximize = restoredState?.isMaximized === true;
  const initialBounds = restoredState
    ? {
        x: restoredState.x,
        y: restoredState.y,
        width: restoredState.width,
        height: restoredState.height
      }
    : getDefaultWindowBounds();

  mainWindow = new BrowserWindow({
    ...initialBounds,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    backgroundColor: '#010203',
    title: 'HollowRun',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#030405',
      symbolColor: '#f3f5f7',
      height: 28
    },
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webviewTag: false,
      preload: path.join(__dirname, 'loading-preload.cjs'),
      additionalArguments: [
        `--hollowrun-crash-reporting=${isCrashReportingActive() ? '1' : '0'}`,
        `--hollowrun-test-reports=${app.isPackaged ? '0' : '1'}`
      ]
    },
    icon: path.join(__dirname, 'frontend/dist/hollowrun.png')
  });

  mainWindow.webContents.session.webRequest.onBeforeSendHeaders(
    { urls: [`${SERVER_URL}/*`] },
    (details, callback) => {
      callback({
        requestHeaders: {
          ...details.requestHeaders,
          'X-HollowRun-Instance': instanceToken
        }
      });
    }
  );

  mainWindow.setMenuBarVisibility(false);
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigation(url)) event.preventDefault();
  });
  mainWindow.webContents.on('cursor-changed', (event, type) => {
    if (suppressBusyCursor && (type === 'wait' || type === 'progress')) {
      event.preventDefault();
    }
  });
  mainWindow.webContents.on('did-finish-load', publishStartupProgress);
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return;
    captureException(
      new Error(`HollowRun renderer stopped unexpectedly (${details.reason}, exit ${details.exitCode}).`),
      { component: 'renderer-process' }
    );
  });

  const saveWindowState = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    writeWindowState(stateFile, {
      ...mainWindow.getNormalBounds(),
      isMaximized: mainWindow.isMaximized()
    });
  };

  const scheduleWindowStateSave = () => {
    clearTimeout(windowStateSaveTimer);
    windowStateSaveTimer = setTimeout(saveWindowState, 250);
  };

  mainWindow.once('ready-to-show', () => {
    if (shouldMaximize) mainWindow.maximize();
    mainWindow.show();
  });
  mainWindow.on('move', scheduleWindowStateSave);
  mainWindow.on('resize', scheduleWindowStateSave);
  mainWindow.on('maximize', scheduleWindowStateSave);
  mainWindow.on('unmaximize', scheduleWindowStateSave);
  mainWindow.on('close', saveWindowState);
  loadWindowContent();

  mainWindow.on('closed', function () {
    clearTimeout(windowStateSaveTimer);
    windowStateSaveTimer = null;
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return;

  createWindow();
  if (process.platform === 'win32' && !hasDotnetDesktopRuntime()) {
    mainWindow.show();
    mainWindow.focus();
    dotnetRuntimeRequired = true;
    publishStartupProgress();
    return;
  }

  startUpdateCheck();
  scheduleLegacySteamCommunityCleanup();
  updateStartupProgress(20, 'Starting local services...');
  const serverPath = path.join(__dirname, 'backend', 'server.js');
  serverProcess = utilityProcess.fork(serverPath, [], {
    env: {
      ...process.env,
      ELECTRON_APP: 'true',
      HOLLOWRUN_INSTANCE_TOKEN: instanceToken,
      HOLLOWRUN_USER_DATA: app.getPath('userData')
    },
    stdio: 'pipe'
  });
  serverProcess.stdout?.on('data', (data) => console.log(data.toString().trimEnd()));
  serverProcess.stderr?.on('data', (data) => {
    const message = data.toString().trimEnd();
    backendStderr = `${backendStderr}\n${message}`.slice(-4000);
    console.error(message);
  });
  serverProcess.on('exit', (code) => {
    backendExitCode = code ?? -1;
    if (code !== 0) {
      console.error(`Backend process exited with code ${code}.`);
      if (!isQuitting) {
        captureException(
          new Error(`HollowRun backend exited unexpectedly with code ${code}.`),
          { component: 'backend-process' }
        );
      }
    }
  });

  if (await waitForServer()) {
    updateStartupProgress(82, 'Checking the Steam Client connection...');
    const status = await getBackendStatus();
    if (!isSteamClientReady(status)) {
      await showSteamClientRequired(status);
      app.quit();
      return;
    }

    updateStartupProgress(88, 'Loading your Steam library...');
    backendReady = true;
    loadWindowContent();
    cleanupSuccessfulPortableUpdate();
    showPortableUpdateDownloadError();
    flushQueuedUpdatePrompt();
    promptForDownloadedUpdate();
    showUpdateReleaseNotice();
  } else {
    console.error('Backend server failed to start on port 3824 in time.');
    await showBackendStartupFailure();
    app.quit();
  }

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}).catch(error => {
  const startupError = error instanceof Error ? error : new Error(String(error));
  console.error(`Unexpected HollowRun startup failure: ${startupError.message}`);
  captureException(startupError, { component: 'app-startup' });
  if (app.isReady()) {
    dialog.showErrorBox(
      'HollowRun Startup Failed',
      'HollowRun encountered an unexpected error while starting. Restart the application and check whether security software blocked one of its processes.'
    );
  }
  app.quit();
});

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

function killProcessTree(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
        timeout: 5000
      });
    } catch {}
    return;
  }
  try { process.kill(pid, 'SIGKILL'); } catch {}
}

function requestBackendShutdown() {
  return new Promise(resolve => {
    const payload = Buffer.from('{}');
    let request;
    try {
      request = http.request({
        hostname: '127.0.0.1',
        port: 3824,
        path: '/api/shutdown',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': payload.length,
          'X-HollowRun-Instance': instanceToken
        }
      }, response => {
        response.resume();
        resolve(response.statusCode === 200);
      });
    } catch {
      resolve(false);
      return;
    }
    request.setTimeout(3000, () => {
      request.destroy();
      resolve(false);
    });
    request.once('error', () => resolve(false));
    request.end(payload);
  });
}

function shutdownBackendProcess(child) {
  return new Promise(resolve => {
    if (!child || backendExitCode !== null) {
      resolve();
      return;
    }
    const pid = child.pid;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = setTimeout(() => {
      console.log('Backend did not exit in time; stopping its process tree.');
      killProcessTree(pid);
      try { child.kill(); } catch {}
      finish();
    }, SERVER_SHUTDOWN_TIMEOUT_MS);
    child.once('exit', () => {
      clearTimeout(timer);
      finish();
    });
    requestBackendShutdown();
  });
}

app.on('before-quit', (event) => {
  isQuitting = true;
  if (serverProcess && !backendShutdownStarted) {
    event.preventDefault();
    backendShutdownStarted = true;
    const child = serverProcess;
    console.log('Asking the backend to stop idle sessions...');
    shutdownBackendProcess(child).finally(() => {
      serverProcess = null;
      app.quit();
    });
  }
});
