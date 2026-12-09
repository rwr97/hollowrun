import { UserRoundCheck, Users } from 'lucide-react';

export default function ProfileView({
  connected,
  preferences,
  pending,
  feedback,
  onToggleAutoAcceptFriendInvites
}) {
  const enabled = preferences?.autoAcceptFriendInvites === true;
  const status = preferences?.autoAcceptFriendInvitesStatus;
  const isBusy = pending === true;
  const statusLabel = !connected
    ? 'Steam offline'
    : !preferences
      ? 'Loading...'
      : enabled
        ? status?.running
          ? 'Checking...'
          : 'On'
        : 'Off';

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

        <div className="settings-row">
          <div className="settings-row-copy">
            <label htmlFor="auto-accept-friend-invites">Auto accept friend invites</label>
            <p>
              Off by default. While HollowRun is open, accept incoming Steam friend invites for the
              active account. Sent invites are left alone.
            </p>
          </div>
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
