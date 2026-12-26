import {
  Gamepad2, CheckSquare, UserCircle, History, CreditCard, ChevronUp, MessageSquareText, Settings as SettingsIcon, Trophy, Star, Users
} from 'lucide-react';
import { BRAND_LOGO } from '../app/constants.js';

export function Sidebar({ app }) {
  const {
    status,
    showProfileDecorations,
    activeTab,
    setActiveTab,
    avatarLoadFailed,
    setAvatarLoadFailed,
    avatarFrameLoadFailed,
    setAvatarFrameLoadFailed,
    miniBackgroundLoadFailed,
    setMiniBackgroundLoadFailed,
    miniBackgroundVideoLoadFailed,
    setMiniBackgroundVideoLoadFailed,
    isProfileMenuOpen,
    presenceDraft,
    setPresenceDraft,
    presencePending,
    presenceFeedback,
    setPresenceFeedback,
    profileMenuRef,
    handleProfileMenuToggle,
    handleApplyPresence,
    handleClearPresence,
    handleSetupPresence,
    miniProfileBackgroundVideoUrl,
    miniProfileBackgroundVideoType,
    presenceByteLength,
    presenceStatus,
    canApplyPresence,
    presenceSetupReady
  } = app;

  return (
      <aside className="sidebar-left">
        <div className="brand-section">
          <div className="brand-icon">
            <img src={BRAND_LOGO} alt="" className="brand-logo" />
          </div>
          <div className="brand-text-block">
            <div className="brand-title">HollowRun</div>
            <div className="brand-version" title="HollowRun application version">
              {status?.appVersion ? `v${status.appVersion}` : 'v—'}
            </div>
          </div>
        </div>

        <div className="nav-menu">
          <button type="button" className={`nav-item ${activeTab === 'installed' ? 'active' : ''}`} onClick={() => setActiveTab('installed')}>
            <Gamepad2 size={18} className="nav-icon" />
            <span>Installed Games</span>
          </button>
          <button type="button" className={`nav-item ${activeTab === 'library' ? 'active' : ''}`} onClick={() => setActiveTab('library')}>
            <CheckSquare size={18} className="nav-icon" />
            <span>Library</span>
          </button>
          <button type="button" className={`nav-item ${activeTab === 'cards' ? 'active' : ''}`} onClick={() => setActiveTab('cards')}>
            <CreditCard size={18} className="nav-icon" />
            <span>Games With Cards</span>
          </button>
          <button type="button" className={`nav-item ${activeTab === 'recent' ? 'active' : ''}`} onClick={() => setActiveTab('recent')}>
            <History size={18} className="nav-icon" />
            <span>Recent Games</span>
          </button>
          <button type="button" className={`nav-item ${activeTab === 'favorites' ? 'active' : ''}`} onClick={() => setActiveTab('favorites')}>
            <Star size={18} className="nav-icon" />
            <span>Favorite Games</span>
          </button>
          <button type="button" className={`nav-item ${activeTab === 'achievements' ? 'active' : ''}`} onClick={() => setActiveTab('achievements')}>
            <Trophy size={18} className="nav-icon" />
            <span>Achievements</span>
          </button>
          <button type="button" className={`nav-item ${activeTab === 'profile' ? 'active' : ''}`} onClick={() => setActiveTab('profile')}>
            <Users size={18} className="nav-icon" />
            <span>Profile</span>
          </button>
          <button type="button" className={`nav-item nav-settings ${activeTab === 'settings' ? 'active' : ''}`} onClick={() => setActiveTab('settings')}>
            <SettingsIcon size={18} className="nav-icon" />
            <span>Settings</span>
          </button>
        </div>

        <div className="sidebar-profile-control" ref={profileMenuRef}>
          {isProfileMenuOpen && (
            <section className="profile-menu" id="steam-profile-menu" aria-label="Steam profile actions">
              <div className="profile-menu-heading">
                <span className="profile-menu-icon"><MessageSquareText size={15} /></span>
                <div>
                  <strong>Custom In-Game</strong>
                  <span>{
                    presenceStatus.active
                      ? 'Hidden ghost running'
                      : !presenceStatus.optedIn
                        ? 'Off'
                        : presenceStatus.debuggerReady
                          ? 'Steam is ready'
                          : presenceStatus.restartRequired
                            ? 'Restart Steam once'
                            : 'Steam setup required'
                  }</span>
                </div>
              </div>
              {!presenceSetupReady ? (
                <div className="presence-setup">
                  <button
                    type="button"
                    className="presence-setup-btn"
                    disabled={presencePending}
                    onClick={handleSetupPresence}
                  >
                    {presencePending
                      ? 'Checking...'
                      : presenceStatus.optedIn
                        ? 'Check Steam again'
                        : 'Enable hidden ghost'}
                  </button>
                </div>
              ) : (
                <form className="presence-form" onSubmit={handleApplyPresence}>
                  <label htmlFor="custom-presence-input">Custom status</label>
                  <input
                    id="custom-presence-input"
                    type="text"
                    value={presenceDraft}
                    maxLength={240}
                    placeholder="What are you playing?"
                    autoComplete="off"
                    autoFocus
                    onChange={event => {
                      setPresenceDraft(event.target.value);
                      setPresenceFeedback(null);
                    }}
                  />
                  <div className={`presence-byte-count ${presenceByteLength > 240 ? 'over-limit' : ''}`}>
                    {presenceByteLength}/240 bytes
                  </div>
                  <div className="presence-actions">
                    <button
                      type="submit"
                      className="presence-apply-btn"
                      disabled={!canApplyPresence || presencePending || !presenceDraft.trim() || presenceByteLength > 240}
                    >
                      {presencePending ? 'Applying...' : presenceStatus.active ? 'Reapply' : 'Apply'}
                    </button>
                    <button
                      type="button"
                      className="presence-clear-btn"
                      disabled={presencePending || !presenceStatus.active}
                      onClick={handleClearPresence}
                    >
                      Stop
                    </button>
                  </div>
                </form>
              )}
              {presenceFeedback && (
                <div className={`presence-feedback ${presenceFeedback.type}`} role="status">
                  {presenceFeedback.text}
                </div>
              )}
            </section>
          )}
          <button
            type="button"
            className={`sidebar-profile ${(
              showProfileDecorations && (
                (status?.activeUser?.miniProfileBackgroundUrl && !miniBackgroundLoadFailed)
                || (miniProfileBackgroundVideoUrl && !miniBackgroundVideoLoadFailed)
              )
            ) ? 'has-mini-background' : ''} ${!showProfileDecorations ? 'no-profile-decorations' : ''} ${isProfileMenuOpen ? 'menu-open' : ''}`}
            aria-expanded={isProfileMenuOpen}
            aria-controls="steam-profile-menu"
            onClick={handleProfileMenuToggle}
          >
            {showProfileDecorations && status?.activeUser?.miniProfileBackgroundUrl && !miniBackgroundLoadFailed && (
              <img
                className="profile-mini-background"
                src={status.activeUser.miniProfileBackgroundUrl}
                alt=""
                aria-hidden="true"
                onError={() => setMiniBackgroundLoadFailed(true)}
              />
            )}
            {showProfileDecorations && miniProfileBackgroundVideoUrl && !miniBackgroundVideoLoadFailed && (
              <video
                className="profile-mini-background"
                autoPlay
                muted
                loop
                playsInline
                preload="auto"
                poster={status?.activeUser?.miniProfileBackgroundUrl || undefined}
                aria-hidden="true"
                onError={() => setMiniBackgroundVideoLoadFailed(true)}
              >
                <source
                  src={miniProfileBackgroundVideoUrl}
                  type={miniProfileBackgroundVideoType}
                />
              </video>
            )}
            <div className="profile-card-shade" aria-hidden="true" />
            <div className="profile-info">
              <div className={`profile-avatar-shell ${showProfileDecorations && status?.activeUser?.avatarFrameUrl && !avatarFrameLoadFailed ? 'has-avatar-frame' : ''}`}>
                <div className="profile-avatar">
                  {status?.activeUser?.avatarUrl && !avatarLoadFailed ? (
                    <img
                      src={status.activeUser.avatarUrl}
                      alt={`${status.activeUser.personaName} Steam profile`}
                      onError={() => setAvatarLoadFailed(true)}
                    />
                  ) : (
                    <UserCircle size={22} />
                  )}
                </div>
                {showProfileDecorations && status?.activeUser?.avatarFrameUrl && !avatarFrameLoadFailed && (
                  <img
                    className="profile-avatar-frame"
                    src={status.activeUser.avatarFrameUrl}
                    alt=""
                    aria-hidden="true"
                    onError={() => setAvatarFrameLoadFailed(true)}
                  />
                )}
              </div>
              <div className="profile-copy">
                <div className="profile-name">{status?.activeUser?.personaName || 'Steam Client'}</div>
                <div className="profile-subtitle">
                  <span className="profile-status-dot" />
                  Steam connected
                </div>
              </div>
              <ChevronUp size={15} className={`profile-menu-chevron ${isProfileMenuOpen ? 'open' : ''}`} />
            </div>
          </button>
        </div>
      </aside>
  );
}
