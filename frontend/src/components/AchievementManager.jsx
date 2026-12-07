import {
  Search, X, Trophy, ShieldAlert, LockKeyhole, LockOpen
} from 'lucide-react';
import {
  getDisplayGameName
} from '../app-utils.js';
import { GameIcon } from '../GameArtwork.jsx';

export function AchievementManager({ app }) {
  const {
    achievementSearchQuery,
    setAchievementSearchQuery,
    isAchievementEditMode,
    selectedAchievementGame,
    achievementSummary,
    achievementPendingId,
    achievementBulkPending,
    openAchievementGame,
    handleAchievementEditModeToggle,
    handleAchievementStateChange,
    handleAllAchievementStates,
    visibleAchievementGames
  } = app;

  return (
          <section className="achievements-page" aria-label="Achievement manager">
            <div className="ranking-warning" role="alert">
              <ShieldAlert size={22} aria-hidden="true" />
              <div>
                <strong>Ranking-site safety notice</strong>
                <p>Unlocking, relocking, or editing achievements with third-party tools can cause your profile to be flagged or banned by achievement-ranking websites. Only enter edit mode if you understand that risk.</p>
              </div>
              <button
                type="button"
                className={`achievement-edit-mode-btn ${isAchievementEditMode ? 'active' : ''}`}
                onClick={handleAchievementEditModeToggle}
                aria-pressed={isAchievementEditMode}
              >
                {isAchievementEditMode ? 'Exit edit mode' : 'Enter edit mode'}
              </button>
            </div>

            <div className="games-search-wrap achievement-search-wrap" role="search">
              <div className="search-box games-search-box">
                <Search className="search-icon" aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Search achievement games by name or AppID"
                  placeholder="Search by game name or AppID..."
                  value={achievementSearchQuery}
                  onChange={event => setAchievementSearchQuery(event.target.value)}
                />
                {achievementSearchQuery && (
                  <button type="button" className="search-clear" aria-label="Clear achievement search" onClick={() => setAchievementSearchQuery('')}>
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>

            <div className="achievement-layout">
              <section className="achievement-picker">
                <div className="section-header">
                  <div className="section-title"><Trophy size={18} /> Choose a game <span className="badge">{visibleAchievementGames.length}</span></div>
                </div>
                <div className="achievement-game-list">
                  {visibleAchievementGames.length === 0 && (
                    <div className="achievement-no-results">No games match this search.</div>
                  )}
                  {visibleAchievementGames.map(game => {
                    return (
                      <button
                        type="button"
                        key={game.appid}
                        className={`achievement-game-row ${selectedAchievementGame?.appid === game.appid ? 'selected' : ''}`}
                        onClick={() => openAchievementGame(game)}
                      >
                        <GameIcon appId={game.appid} name={getDisplayGameName(game)} />
                        <span className="achievement-game-name">{getDisplayGameName(game)}</span>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="achievement-detail" aria-live="polite">
                {!selectedAchievementGame ? (
                  <div className="achievement-placeholder"><Trophy size={30} /><strong>Select a game</strong><span>Live achievement progress loads when you enter edit mode.</span></div>
                ) : (
                  <>
                    <div className="achievement-detail-header">
                      <div><span className={`achievement-kicker ${isAchievementEditMode ? 'edit-mode' : ''}`}>{isAchievementEditMode ? 'Edit mode' : 'Steam client progress'}</span><h2>{getDisplayGameName(selectedAchievementGame)}</h2></div>
                    </div>
                    {isAchievementEditMode && achievementSummary.status === 'ready' && (
                      <div className="achievement-bulk-actions">
                        <span>All achievements</span>
                        <button type="button" className="achievement-state-btn unlock" disabled={achievementBulkPending || achievementPendingId !== null} onClick={() => handleAllAchievementStates('unlock')}><LockOpen size={14} /> {achievementBulkPending ? 'Applying…' : 'Unlock all'}</button>
                        <button type="button" className="achievement-state-btn lock" disabled={achievementBulkPending || achievementPendingId !== null} onClick={() => handleAllAchievementStates('lock')}><LockKeyhole size={14} /> {achievementBulkPending ? 'Applying…' : 'Lock all'}</button>
                      </div>
                    )}
                    {achievementSummary.status === 'idle' && (
                      <div className="achievement-unavailable">Enter edit mode to load live progress. Steam may briefly show this game as playing while progress is loaded.</div>
                    )}
                    {achievementSummary.status === 'loading' && <div className="achievement-loading">Reading achievement progress from Steam…</div>}
                    {achievementSummary.status === 'ready' && (
                      <>
                        <div className="achievement-progress-card">
                          <span>Achievements unlocked</span>
                          <strong>{achievementSummary.data.unlocked} <em>/ {achievementSummary.data.total}</em></strong>
                          <div className="achievement-progress-track"><span style={{ width: `${achievementSummary.data.percent}%` }} /></div>
                          <small>{achievementSummary.data.percent}% complete</small>
                        </div>
                        <div className="achievement-items" aria-label="Game achievements">
                          {(achievementSummary.data.achievements || []).map(achievement => (
                            <article key={achievement.id} className={`achievement-item ${achievement.unlocked ? 'unlocked' : 'locked'}`}>
                              <span className="achievement-state-icon" aria-hidden="true">
                                {achievement.unlocked ? <LockOpen size={16} /> : <LockKeyhole size={16} />}
                                <img
                                  className="achievement-icon"
                                  src={`/api/achievements/${selectedAchievementGame.appid}/icon/${encodeURIComponent(achievement.id)}`}
                                  alt=""
                                  loading="lazy"
                                  onError={event => { event.currentTarget.style.display = 'none'; }}
                                />
                              </span>
                              <div className="achievement-item-copy">
                                <strong>{achievement.name}</strong>
                                {achievement.description && <span>{achievement.description}</span>}
                                <code>{achievement.id}</code>
                              </div>
                              {isAchievementEditMode && (
                                <button
                                  type="button"
                                  className={`achievement-state-btn ${achievement.unlocked ? 'lock' : 'unlock'}`}
                                  disabled={achievementPendingId !== null}
                                  onClick={() => handleAchievementStateChange(achievement.id, achievement.unlocked ? 'lock' : 'unlock')}
                                >
                                  {achievementPendingId === achievement.id
                                    ? 'Applying…'
                                    : achievement.unlocked ? <><LockKeyhole size={14} /> Lock</> : <><LockOpen size={14} /> Unlock</>}
                                </button>
                              )}
                            </article>
                          ))}
                        </div>
                      </>
                    )}
                    {achievementSummary.status === 'unavailable' && <div className="achievement-unavailable">The running Steam client did not provide achievement data for this game. The game may not have achievements, its stats may be unavailable, or Steam may be temporarily unavailable.</div>}
                  </>
                )}
              </section>
            </div>
          </section>
  );
}
