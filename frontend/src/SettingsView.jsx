import { Bug, Database, Download, ExternalLink, Palette, RotateCcw, RotateCw, Send, ShieldCheck } from 'lucide-react';

export default function SettingsView({
  settings,
  themeColor,
  isDefaultThemeColor,
  onThemeColorChange,
  isLightMode,
  onLightModeChange,
  showProfileDecorations,
  onProfileDecorationsChange,
  onResetThemeColor,
  pendingAction,
  feedback,
  onToggleAutomaticUpdates,
  onToggleReports,
  onRestart,
  onCheckForUpdates,
  onClearCache,
  onTestReport,
  testReportsAvailable
}) {
  const diagnostics = settings?.diagnostics;
  const configured = diagnostics?.reportingConfigured === true;
  const enabled = diagnostics?.autoSendCrashReports === true;
  const active = diagnostics?.reportingActive === true;
  const restartRequired = diagnostics?.restartRequired === true;
  const isBusy = Boolean(pendingAction);
  const automaticUpdates = settings?.updates?.automaticUpdates !== false;
  const updateFeedback = feedback?.area === 'updates' ? feedback : null;
  const settingsFeedback = feedback?.area === 'updates' ? null : feedback;
  const status = !settings
    ? 'Loading...'
    : !configured
      ? 'Build setup required'
      : restartRequired
        ? 'Restart required'
        : active
          ? 'Active'
          : 'Off';

  return (
    <section className="settings-page" aria-label="HollowRun settings">
      <div className="settings-card">
        <div className="settings-card-heading">
          <span className="settings-card-icon"><Palette size={20} /></span>
          <div>
            <h2>Appearance</h2>
            <p>Choose light or dark mode and customize your accent color.</p>
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-row-copy">
            <label htmlFor="light-mode">Light mode</label>
            <p>Switch between light and dark appearance. Dark mode is the default.</p>
          </div>
          <button
            type="button"
            id="light-mode"
            className={`settings-toggle ${isLightMode ? 'enabled' : ''}`}
            role="switch"
            aria-checked={isLightMode}
            aria-label="Light mode"
            onClick={() => onLightModeChange(!isLightMode)}
          >
            <span aria-hidden="true" />
          </button>
        </div>
        <div className="settings-row">
          <div className="settings-row-copy">
            <label htmlFor="theme-color">Theme color</label>
            <p>Choose any color or select one of the color picker’s presets.</p>
          </div>
          <div className="settings-color-controls">
            <input
              id="theme-color"
              className="settings-color-picker"
              type="color"
              value={themeColor}
              aria-label="Theme color"
              onChange={event => onThemeColorChange(event.target.value)}
            />
            <button
              type="button"
              className="settings-color-reset"
              disabled={isDefaultThemeColor}
              title="Reset theme color to the default blue"
              onClick={onResetThemeColor}
            >
              <RotateCcw size={13} /> Reset to default
            </button>
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-row-copy">
            <label htmlFor="steam-profile-decorations">Steam profile decorations</label>
            <p>Show the Steam profile background, mini-profile background, and avatar frame.</p>
          </div>
          <button
            type="button"
            id="steam-profile-decorations"
            className={`settings-toggle ${showProfileDecorations ? 'enabled' : ''}`}
            role="switch"
            aria-checked={showProfileDecorations}
            aria-label="Show Steam profile decorations"
            onClick={() => onProfileDecorationsChange(!showProfileDecorations)}
          >
            <span aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="settings-card">
        <div className="settings-card-heading">
          <span className="settings-card-icon"><Download size={20} /></span>
          <div>
            <h2>Updates</h2>
            <p>HollowRun downloads and installs a new version only after you confirm.</p>
          </div>
          <span className={`settings-status ${automaticUpdates ? 'active' : ''}`}>{automaticUpdates ? 'On' : 'Off'}</span>
        </div>

        <div className="settings-row">
          <div className="settings-row-copy">
            <label htmlFor="automatic-updates">Automatic updates</label>
            <p>On by default. HollowRun checks when it starts, then asks before downloading and again before installing. Turn this off to check only when you choose. Closing the app never installs an update.</p>
          </div>
          <button
            type="button"
            id="automatic-updates"
            className={`settings-toggle ${automaticUpdates ? 'enabled' : ''}`}
            role="switch"
            aria-checked={automaticUpdates}
            aria-label="Automatic updates"
            disabled={!settings || isBusy}
            onClick={() => onToggleAutomaticUpdates(!automaticUpdates)}
          >
            <span aria-hidden="true" />
          </button>
        </div>

        {updateFeedback && (
          <div className={`settings-feedback ${updateFeedback.type}`} role="status">
            {updateFeedback.text}
          </div>
        )}

        <div className="settings-actions">
          <button
            type="button"
            disabled={isBusy || !window.hollowrun?.checkForUpdates}
            onClick={onCheckForUpdates}
          >
            <RotateCw size={14} /> {pendingAction === 'update' ? 'Checking...' : 'Check for updates'}
          </button>
          <button
            type="button"
            disabled={!window.hollowrun?.openHomePage}
            onClick={() => window.hollowrun.openHomePage()}
          >
            <ExternalLink size={14} /> Home page
          </button>
          <button
            type="button"
            disabled={!window.hollowrun?.openReleasesPage}
            onClick={() => window.hollowrun.openReleasesPage()}
          >
            <ExternalLink size={14} /> View releases
          </button>
        </div>
      </div>

      <div className="settings-card">
        <div className="settings-card-heading">
          <span className="settings-card-icon"><ShieldCheck size={20} /></span>
          <div>
            <h2>Privacy &amp; diagnostics</h2>
            <p>Control whether unexpected application failures are reported.</p>
          </div>
          <span className={`settings-status ${active && !restartRequired ? 'active' : ''}`}>{status}</span>
        </div>

        <div className="settings-row">
          <div className="settings-row-copy">
            <label htmlFor="automatic-crash-reports">Automatically send crash reports</label>
            <p>Disabled by default. A restart applies changes to native crash monitoring.</p>
          </div>
          <button
            type="button"
            id="automatic-crash-reports"
            className={`settings-toggle ${enabled ? 'enabled' : ''}`}
            role="switch"
            aria-checked={enabled}
            aria-label="Automatically send crash reports"
            disabled={!settings || isBusy || (!configured && !enabled)}
            onClick={() => onToggleReports(!enabled)}
          >
            <span aria-hidden="true" />
          </button>
        </div>

        {!configured && settings && (
          <div className="settings-notice warning" role="status">
            Crash reporting has no Sentry destination in this build, so it cannot be enabled yet.
          </div>
        )}

        <div className="settings-report-details">
          <div className="settings-detail-title"><Bug size={15} /> What a report contains</div>
          <p>
            HollowRun sends the app version, Windows and runtime versions, the failing component,
            the error, and its stack trace. Low-level crashes may include one native minidump per run.
          </p>
          <p>
            HollowRun does not deliberately attach Steam identity or library data, custom status text,
            request headers or bodies, cookies, screenshots, activity logs, or local variables. Native
            minidumps can still contain fragments of process memory or local file paths.
          </p>
        </div>

        {restartRequired && (
          <div className="settings-notice" role="status">
            <span>Your preference is saved. Restart HollowRun to {enabled ? 'start' : 'fully stop'} reporting.</span>
            <button type="button" disabled={isBusy} onClick={onRestart}>
              <RotateCw size={14} /> Restart now
            </button>
          </div>
        )}

        {settingsFeedback && (
          <div className={`settings-feedback ${settingsFeedback.type}`} role="status">
            {settingsFeedback.text}
          </div>
        )}

        <div className="settings-report-details">
          <div className="settings-detail-title"><Database size={15} /> Maintenance</div>
          <p>Clear HollowRun’s cached web data and local game metadata, then restart the app. Your settings and downloaded updates are kept.</p>
          <div className="settings-actions">
            <button
              type="button"
              disabled={isBusy || !window.hollowrun?.clearCacheAndRestart}
              onClick={onClearCache}
            >
              <Database size={14} /> {pendingAction === 'clear-cache' ? 'Clearing...' : 'Clear app cache and restart'}
            </button>
          </div>
          {testReportsAvailable && (
            <div className="settings-actions">
              <button
                type="button"
                disabled={!active || restartRequired || isBusy}
                title={!active ? 'Enable reporting and restart HollowRun first' : 'Send a test event to Sentry'}
                onClick={onTestReport}
              >
                <Send size={14} /> {pendingAction === 'test' ? 'Sending...' : 'Send test report'}
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
