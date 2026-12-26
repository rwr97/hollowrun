import { useHollowRunApp } from './app/useHollowRunApp.js';
import { AchievementManager } from './components/AchievementManager.jsx';
import { FeedbackControl } from './components/FeedbackControl.jsx';
import { GameLibrary } from './components/GameLibrary.jsx';
import { LoadingScreen } from './components/LoadingScreen.jsx';
import { MainHeader } from './components/MainHeader.jsx';
import { SessionRail } from './components/SessionRail.jsx';
import { Sidebar } from './components/Sidebar.jsx';
import ProfileView from './ProfileView.jsx';
import SettingsView from './SettingsView.jsx';

export default function App() {
  const app = useHollowRunApp();
  if (app.loading) return <LoadingScreen isElectron={app.isElectron} />;

  return (
    <div className={`app-layout ${app.isElectron ? 'electron-window' : ''} ${app.isSettingsView ? 'settings-view' : ''}`} style={app.profileWallpaperStyle}>
      {app.profileWallpaperVideoUrl && !app.profileWallpaperVideoLoadFailed && (
        <video
          className="profile-wallpaper-video"
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          poster={app.status?.activeUser?.profileWallpaperUrl || undefined}
          aria-hidden="true"
          onError={() => app.setProfileWallpaperVideoLoadFailed(true)}
        >
          <source src={app.profileWallpaperVideoUrl} type={app.profileWallpaperVideoType} />
        </video>
      )}
      {app.isElectron && <div className="window-drag-region" aria-hidden="true" />}
      {app.isElectron && <FeedbackControl />}
      <Sidebar app={app} />
      <main className="main-content">
        <MainHeader app={app} />
        {app.isSettingsView ? (
          <SettingsView
            settings={app.appSettings}
            themeColor={app.themeColor}
            isDefaultThemeColor={app.themeColor === '#078ff2'}
            onThemeColorChange={app.handleThemeColorChange}
            isLightMode={app.isLightMode}
            onLightModeChange={app.handleLightModeChange}
            showProfileDecorations={app.showProfileDecorations}
            onProfileDecorationsChange={app.handleProfileDecorationsChange}
            onResetThemeColor={app.handleResetThemeColor}
            pendingAction={app.settingsPendingAction}
            feedback={app.settingsFeedback}
            onToggleAutomaticUpdates={app.handleToggleAutomaticUpdates}
            onToggleReports={app.handleToggleCrashReports}
            onRestart={app.handleRestartApp}
            onCheckForUpdates={app.handleCheckForUpdates}
            onClearCache={app.handleClearCache}
            onTestReport={app.handleTestCrashReport}
            testReportsAvailable={window.hollowrun?.testReportsAvailable === true}
          />
        ) : app.isProfileView ? (
          <ProfileView
            connected={Boolean(app.status?.steamClientConnected && app.activeSteamId)}
            preferences={app.profilePreferences}
            pending={app.profilePreferencesPending}
            feedback={app.profilePreferencesFeedback}
            onToggleAutoAcceptFriendInvites={app.handleToggleAutoAcceptFriendInvites}
            onClearRecentlyAcceptedFriends={app.handleClearRecentlyAcceptedFriends}
          />
        ) : app.isAchievementsView ? (
          <AchievementManager app={app} />
        ) : (
          <GameLibrary app={app} />
        )}
      </main>
      {!app.isSettingsView && <SessionRail app={app} />}
    </div>
  );
}
