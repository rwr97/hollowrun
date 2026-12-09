import { useEffect, useRef, useState } from 'react';
import { ChevronDown, UserRoundCheck, Users } from 'lucide-react';

function formatAcceptedAt(acceptedAt) {
  const timestamp = Number(acceptedAt);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
  try {
    return new Date(timestamp).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return '';
  }
}

export default function ProfileView({
  connected,
  preferences,
  pending,
  feedback,
  onToggleAutoAcceptFriendInvites,
  onClearRecentlyAcceptedFriends
}) {
  const enabled = preferences?.autoAcceptFriendInvites === true;
  const status = preferences?.autoAcceptFriendInvitesStatus;
  const recentlyAcceptedFriends = Array.isArray(preferences?.recentlyAcceptedFriends)
    ? preferences.recentlyAcceptedFriends
    : [];
  const isBusy = pending === true;
  const [isAcceptedMenuOpen, setIsAcceptedMenuOpen] = useState(false);
  const acceptedMenuRef = useRef(null);
  const statusLabel = !connected
    ? 'Steam offline'
    : !preferences
      ? 'Loading...'
      : enabled
        ? 'On'
        : 'Off';

  useEffect(() => {
    if (!isAcceptedMenuOpen) return undefined;
    const handlePointerDown = event => {
      if (!acceptedMenuRef.current?.contains(event.target)) setIsAcceptedMenuOpen(false);
    };
    const handleKeyDown = event => {
      if (event.key === 'Escape') setIsAcceptedMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isAcceptedMenuOpen]);

  const handleClearList = () => {
    if (!onClearRecentlyAcceptedFriends || recentlyAcceptedFriends.length === 0 || isBusy) return;
    const confirmed = window.confirm(
      'Clear the recently accepted list for this Steam account? This only removes HollowRun history.'
    );
    if (!confirmed) return;
    onClearRecentlyAcceptedFriends();
  };

  return (
    <section className="settings-page" aria-label="HollowRun profile">
      <div className="settings-card">
        <div className="settings-card-heading">
          <span className="settings-card-icon"><Users size={20} /></span>
          <div>
            <h2>Friends</h2>
            <p>Account-local Steam profile controls for the signed-in client.</p>
          </div>
          <span className={`settings-status ${enabled ? 'active' : ''}`}>{statusLabel}</span>
        </div>

        <div className="settings-row settings-row-with-menu">
          <div className="settings-row-copy">
            <label htmlFor="auto-accept-friend-invites">Auto accept friend invites</label>
            <p>
              Off by default. While HollowRun is open, accept incoming Steam friend invites for the
              active account. Sent invites are left alone.
            </p>
          </div>
          <div className="settings-row-controls" ref={acceptedMenuRef}>
            <button
              type="button"
              className={`settings-menu-trigger ${isAcceptedMenuOpen ? 'open' : ''}`}
              aria-expanded={isAcceptedMenuOpen}
              aria-controls="auto-accepted-friends-menu"
              aria-label="Recently auto-accepted friends"
              disabled={!preferences}
              onClick={() => setIsAcceptedMenuOpen(previous => !previous)}
            >
              <span>{recentlyAcceptedFriends.length}</span>
              <ChevronDown size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              id="auto-accept-friend-invites"
              className={`settings-toggle ${enabled ? 'enabled' : ''}`}
              role="switch"
              aria-checked={enabled}
              aria-label="Auto accept friend invites"
              disabled={!connected || !preferences || isBusy}
              onClick={() => onToggleAutoAcceptFriendInvites(!enabled)}
            >
              <span aria-hidden="true" />
            </button>

            {isAcceptedMenuOpen && (
              <section
                className="settings-popup-menu"
                id="auto-accepted-friends-menu"
                aria-label="Recently auto-accepted friends"
              >
                <div className="settings-popup-heading">
                  <span className="settings-popup-icon"><UserRoundCheck size={15} /></span>
                  <div>
                    <strong>Recently accepted</strong>
                    <span>Friends HollowRun auto-accepted for this account</span>
                  </div>
                </div>
                {recentlyAcceptedFriends.length === 0 ? (
                  <p className="settings-popup-empty">No auto-accepted friends yet.</p>
                ) : (
                  <>
                    <ul className="settings-popup-list">
                      {recentlyAcceptedFriends.map(friend => {
                        const when = formatAcceptedAt(friend.acceptedAt);
                        return (
                          <li key={friend.steamId}>
                            <div className="settings-popup-friend">
                              <strong title={friend.personaName}>{friend.personaName}</strong>
                              <span title={friend.steamId}>{friend.steamId}</span>
                            </div>
                            {when && <time dateTime={new Date(friend.acceptedAt).toISOString()}>{when}</time>}
                          </li>
                        );
                      })}
                    </ul>
                    <div className="settings-popup-actions">
                      <button
                        type="button"
                        className="settings-popup-clear"
                        disabled={isBusy || !connected}
                        onClick={handleClearList}
                      >
                        Clear list
                      </button>
                    </div>
                  </>
                )}
              </section>
            )}
          </div>
        </div>

        {enabled && status?.lastAccepted > 0 && (
          <div className="settings-notice" role="status">
            <span>
              <span className="settings-inline-icon"><UserRoundCheck size={14} /></span>
              {' '}Last check accepted {status.lastAccepted} invite{status.lastAccepted === 1 ? '' : 's'}.
            </span>
          </div>
        )}

        {enabled && status?.lastError && (
          <div className="settings-notice warning" role="status">
            <span>Last check could not finish: {status.lastError}.</span>
          </div>
        )}

        {!connected && (
          <div className="settings-notice warning" role="status">
            <span>Connect the Steam desktop client to manage profile preferences for the active account.</span>
          </div>
        )}

        {feedback && (
          <div className={`settings-feedback ${feedback.type}`} role="status">
            {feedback.text}
          </div>
        )}
      </div>
    </section>
  );
}
