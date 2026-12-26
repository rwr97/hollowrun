const { contextBridge, ipcRenderer } = require('electron');

const crashReportingActive = process.argv.includes('--hollowrun-crash-reporting=1');
const testReportsAvailable = process.argv.includes('--hollowrun-test-reports=1');

const hollowrunApi = {
  crashReportingActive,
  testReportsAvailable,
  setBusyCursorSuppressed: enabled => ipcRenderer.send('window:set-suppress-busy-cursor', enabled === true),
  setLightMode: enabled => ipcRenderer.invoke('window:set-light-mode', enabled),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setAutomaticCrashReports: enabled => ipcRenderer.invoke('settings:set-crash-reports', enabled),
  setAutomaticUpdates: enabled => ipcRenderer.invoke('settings:set-automatic-updates', enabled),
  checkForUpdates: () => ipcRenderer.invoke('app:check-for-updates'),
  openReleasesPage: () => ipcRenderer.invoke('app:open-releases'),
  openHomePage: () => ipcRenderer.invoke('app:open-home-page'),
  openRepositoryPage: () => ipcRenderer.invoke('app:open-repository'),
  openDotnetDownloadPage: () => ipcRenderer.invoke('app:open-dotnet-download'),
  closeApp: () => ipcRenderer.invoke('app:quit'),
  submitFeedback: feedback => ipcRenderer.invoke('feedback:submit', feedback),
  restart: () => ipcRenderer.invoke('app:restart'),
  clearCacheAndRestart: () => ipcRenderer.invoke('app:clear-cache-and-restart')
};

if (testReportsAvailable) {
  hollowrunApi.sendTestCrashReport = () => ipcRenderer.invoke('crash-reporting:test');
}

contextBridge.exposeInMainWorld('hollowrun', Object.freeze(hollowrunApi));

let startupState = {
  progress: 8,
  action: 'Preparing application window...'
};

function renderStartupState() {
  const progress = document.getElementById('startup-progress');
  const progressFill = document.getElementById('startup-progress-fill');
  const action = document.getElementById('startup-action');
  if (!progress || !progressFill || !action) return;

  progress.setAttribute('aria-valuenow', String(startupState.progress));
  progressFill.style.width = `${startupState.progress}%`;
  action.textContent = startupState.action;
}

ipcRenderer.on('startup-progress', (_event, nextState) => {
  const progress = Number(nextState?.progress);
  const action = typeof nextState?.action === 'string' ? nextState.action.trim() : '';
  if (!Number.isFinite(progress) || !action) return;

  startupState = {
    progress: Math.max(0, Math.min(100, Math.round(progress))),
    action: action.slice(0, 120)
  };
  renderStartupState();
});

ipcRenderer.on('dotnet-runtime-required', () => {
  document.getElementById('startup-progress')?.setAttribute('hidden', '');
  document.getElementById('startup-action')?.setAttribute('hidden', '');
  document.getElementById('runtime-notice')?.classList.add('visible');
});

window.addEventListener('DOMContentLoaded', () => {
  document.getElementById('download-dotnet')?.addEventListener('click', () => {
    hollowrunApi.openDotnetDownloadPage();
  });
  document.getElementById('close-hollowrun')?.addEventListener('click', () => {
    hollowrunApi.closeApp();
  });
}, { once: true });

window.addEventListener('DOMContentLoaded', renderStartupState, { once: true });
