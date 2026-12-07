import {
  Gamepad2, Activity, Clock, ListChecks, Zap, Square, X, Play
} from 'lucide-react';
import {
  formatDropsLeft, formatTimer
} from '../app-utils.js';
import { GameIcon } from '../GameArtwork.jsx';
import { MAX_CONCURRENT_CARD_GAMES } from '../app/constants.js';

export function SessionRail({ app }) {
  const {
    sessions,
    isQueueStarting,
    queueStartingMode,
    isQueueActive,
    queueCurrentAppId,
    queueCurrentDropsRemaining,
    bulkQueueDropCounts,
    isBulkQueueActive,
    isAnyQueueActive,
    handleRemoveQueuedGame,
    handleStopRun,
    handleStopAll,
    startTaskQueue,
    startAllQueuedGames,
    cardDropCountsByAppId,
    bulkQueueAppIdSet,
    pendingQueuedGames
  } = app;

  return (
      <aside className="sidebar-right">
        <div className="panel-card">
          <div className="panel-header">
            Current Session
            <Activity size={16} className="panel-icon" />
          </div>
          <div className="session-timer-large">
            {sessions.length > 0 ? formatTimer(Math.max(...sessions.map(s => s.elapsedSeconds || 0))) : '00:00:00'}
          </div>
          <div className="session-subtitle">Session uptime</div>
          
          <div className="session-stat-list">
            <div className="session-stat-row">
              <div className="session-stat-lbl"><Clock size={14} /> Started at</div>
              <div className="session-stat-val">
                {sessions.length > 0 ? new Date(sessions[0].startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '--:--'}
              </div>
            </div>
            <div className="session-stat-row">
              <div className="session-stat-lbl"><Gamepad2 size={14} /> Games running</div>
              <div className="session-stat-val">{sessions.length}</div>
            </div>
            <div className="session-stat-row">
              <div className="session-stat-lbl"><ListChecks size={14} /> Tasks active</div>
              <div className="session-stat-val">{sessions.length}</div>
            </div>
          </div>
          
          {sessions.length > 0 && (
            <button className="stop-all-btn" onClick={handleStopAll}>
              <Square size={16} fill="currentColor" /> Stop All
            </button>
          )}
        </div>

        <section className="task-section current-task-section" aria-labelledby="current-task-heading">
          <div className="panel-header task-section-header">
            <span id="current-task-heading">Current Task</span>
            <span className="badge">{sessions.length}</span>
          </div>

          <div className="task-list current-task-list">
            {sessions.map((session) => (
              <div key={session.appId} className="task-item current">
                <GameIcon appId={session.appId} name={session.gameName} />
                <div className="task-text">
                  <div className="task-title" title={session.gameName}>{session.gameName}</div>
                  <div className="task-meta">
                    <span className="task-sub">
                      {isQueueActive && queueCurrentAppId === session.appId
                        ? formatDropsLeft(queueCurrentDropsRemaining)
                        : bulkQueueAppIdSet.has(session.appId)
                          ? formatDropsLeft(bulkQueueDropCounts[session.appId])
                          : Number.isSafeInteger(cardDropCountsByAppId.get(session.appId))
                            ? formatDropsLeft(cardDropCountsByAppId.get(session.appId))
                            : 'Idling now'}
                    </span>
                    <span className="task-elapsed">{formatTimer(session.elapsedSeconds || 0)}</span>
                  </div>
                </div>
                <button
                  className="task-remove-btn"
                  aria-label={`Stop idling ${session.gameName}`}
                  title="Stop idling"
                  onClick={(event) => { event.stopPropagation(); handleStopRun(session.appId); }}
                >
                  <Square size={10} fill="currentColor" />
                </button>
              </div>
            ))}
            {sessions.length === 0 && (
              <div className="task-empty-state">No games currently idling</div>
            )}
          </div>
        </section>

        <section className="task-section queue-task-section" aria-labelledby="task-queue-heading">
          <div className="panel-header task-section-header">
            <span id="task-queue-heading">Card Drop Queue</span>
            <div className="task-section-controls">
              <button
                type="button"
                className="queue-start-btn"
                disabled={pendingQueuedGames.length === 0 || isQueueStarting || isAnyQueueActive || sessions.length > 0}
                title={sessions.length > 0
                  ? 'Stop all running games before starting the queue'
                  : isAnyQueueActive
                    ? 'The card-drop queue is running'
                    : 'Run queued games one at a time'}
                onClick={() => startTaskQueue()}
              >
                <Play size={11} fill="currentColor" />
                {isQueueActive
                  ? '1 by 1 Running'
                  : queueStartingMode === 'sequential'
                    ? 'Starting...'
                    : 'Start 1 by 1'}
              </button>
              <button
                type="button"
                className="queue-start-btn"
                disabled={pendingQueuedGames.length === 0 || isQueueStarting || isAnyQueueActive || sessions.length > 0}
                title={sessions.length > 0
                  ? 'Stop all running games before starting the queue'
                  : isAnyQueueActive
                    ? 'The card-drop queue is running'
                    : `Start up to ${MAX_CONCURRENT_CARD_GAMES} queued games together`}
                onClick={startAllQueuedGames}
              >
                <Zap size={11} fill="currentColor" />
                {isBulkQueueActive
                  ? 'All Running'
                  : queueStartingMode === 'all'
                    ? 'Starting...'
                    : 'Start All'}
              </button>
              <span className="badge">{pendingQueuedGames.length}</span>
            </div>
          </div>

          <div className="task-list queue-task-list">
            {pendingQueuedGames.map((game, index) => (
              <div key={`queued-${game.appId}`} className={`task-item queued ${index === 0 ? 'next' : ''}`}>
                <GameIcon appId={game.appId} name={game.name} />
                <div className="task-text">
                  <div className="task-title" title={game.name}>{game.name}</div>
                  <div className="task-sub">
                    {index === 0 ? 'Next' : `Position ${index + 1}`}
                    {Number.isSafeInteger(game.dropsRemaining)
                      ? ` · ${game.dropsRemaining} drop${game.dropsRemaining === 1 ? '' : 's'} remaining`
                      : ''}
                  </div>
                </div>
                <div className="task-queue-actions">
                  <button className="task-remove-btn" disabled={isQueueStarting} aria-label={`Remove ${game.name} from queue`} title="Remove from queue" onClick={() => handleRemoveQueuedGame(game.appId)}>
                    <X size={11} />
                  </button>
                </div>
              </div>
            ))}
            {pendingQueuedGames.length === 0 && (
              <div className="task-empty-state">No card-drop games queued</div>
            )}
          </div>
        </section>
        
      </aside>
  );
}
