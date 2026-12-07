import {
  Gamepad2, Clock, Zap, Hexagon, Search, X, ListPlus, CreditCard, RotateCw, Star
} from 'lucide-react';
import {
  formatLastPlayed, formatPlaytime, formatTimer, getDisplayGameName, hasPlaceholderGameName
} from '../app-utils.js';
import { GameCover } from '../GameArtwork.jsx';

export function GameLibrary({ app }) {
  const {
    status,
    sessions,
    activeTab,
    favoriteGames,
    searchQuery,
    setSearchQuery,
    isStoreSearchPending,
    setGamePage,
    isQueueStarting,
    queueCurrentAppId,
    cardDrops,
    isAnyQueueActive,
    activeSteamId,
    toggleFavoriteGame,
    handleRefreshCardDrops,
    handleStartRun,
    handleQueueGame,
    handleStopRun,
    cardDropGames,
    cardDropCountsByAppId,
    activeSessionMap,
    queuedAppIds,
    isSearching,
    filteredGames,
    gamePageSize,
    pageCount,
    safeGamePage,
    paginationItems,
    pagedGames,
    pageStart,
    pageEnd,
    stats,
    pageTitle,
    cardEmptyMessage,
    showCardRetry,
    isCardScanRunning
  } = app;

  return (
          <>
        {/* Stats Row */}
        <div className="stats-row">
          <div className="stat-card">
            <div className="stat-icon-wrapper"><Gamepad2 size={24} /></div>
            <div className="stat-details">
              <span className="stat-label">RUNNING</span>
              <span className="stat-value">{sessions.length} <span className="stat-capacity">/ {status?.maxIdleSessions ?? '—'}</span></span>
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-icon-wrapper"><Clock size={24} /></div>
            <div className="stat-details">
              <span className="stat-label">TOTAL TIME</span>
              <span className="stat-value">{Math.floor(stats.totalPlaytimeHours || 0)}h</span>
              <span className="stat-subtext">All time library</span>
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-icon-wrapper"><Zap size={24} /></div>
            <div className="stat-details">
              <span className="stat-label">TOTAL GAMES</span>
              <span className="stat-value">{stats.totalGames || 0}</span>
              <span className="stat-subtext">Discovered history</span>
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-icon-wrapper"><Hexagon size={24} /></div>
            <div className="stat-details">
              <span className="stat-label">INSTALLED</span>
              <span className="stat-value">{stats.installedGames || 0}</span>
              <span className="stat-subtext">Installed locally</span>
            </div>
          </div>
        </div>

        <div className="games-search-wrap" role="search">
          <div className="search-box games-search-box">
            <Search className="search-icon" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search games by name or AppID"
              placeholder="Search by game name or AppID..."
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
            />
            {searchQuery && (
              <button type="button" className="search-clear" aria-label="Clear search" onClick={() => setSearchQuery('')}>
                <X size={14} />
              </button>
            )}
            {isStoreSearchPending && <span className="search-spinner" aria-hidden="true" />}
          </div>
        </div>

        {/* Games Section */}
        <div className="section-header">
          <div className="section-title">
            Games <span className="badge">{activeTab === 'cards' ? `${cardDropGames.length}${cardDrops.incomplete ? '+' : ''} With Drops` : activeTab === 'favorites' ? `${filteredGames.length} Favorites` : `${sessions.length} Running`}</span>
          </div>
          <div className="section-header-actions">
            {isCardScanRunning && (
              <div className="card-scan-indicator" role="status" aria-live="polite">
                <span className="card-scan-visual" aria-hidden="true">
                  <CreditCard size={16} />
                  <span className="card-scan-sweep" />
                </span>
                <span>Scanning card drops</span>
                <span className="card-scan-dots" aria-hidden="true"><i /><i /><i /></span>
              </div>
            )}
            {activeTab === 'cards' && (
              <button
                type="button"
                className="section-refresh-btn"
                disabled={isCardScanRunning || !activeSteamId}
                onClick={handleRefreshCardDrops}
                title={!activeSteamId ? 'Steam client not connected' : isCardScanRunning ? 'Scanning card drops...' : 'Refresh card drops'}
                aria-label="Refresh card drops"
              >
                <RotateCw size={13} className={isCardScanRunning ? 'spinning' : ''} />
                <span>Refresh</span>
              </button>
            )}
          </div>
        </div>

        {/* Games Grid */}
        <div className="games-grid">
          {pagedGames.length === 0 && (
            <div className={`empty-state games-empty-state ${activeTab === 'cards' ? 'cards-empty-state' : ''}`}>
              <span>
                {activeTab === 'cards'
                  ? cardEmptyMessage
                  : isSearching
                    ? 'No games owned by the active Steam account match this search.'
                    : activeTab === 'favorites'
                      ? 'No favorite games yet. Right-click a game in another section to add it here.'
                    : 'No games could be verified for the active Steam account.'}
              </span>
              {activeTab === 'cards' && (showCardRetry || (!isSearching && cardDrops.status === 'ready')) && (
                <button
                  type="button"
                  className="empty-state-action"
                  disabled={isCardScanRunning || !activeSteamId}
                  onClick={handleRefreshCardDrops}
                >
                  {showCardRetry ? 'Try again' : 'Refresh card drops'}
                </button>
              )}
            </div>
          )}
          {pagedGames.map(game => {
            const isRunning = activeSessionMap.has(game.appid);
            const session = activeSessionMap.get(game.appid);
            const isQueued = queuedAppIds.has(game.appid);
            const displayName = getDisplayGameName(game);
            const sessionName = hasPlaceholderGameName(game) ? `AppID ${game.appid}` : displayName;
            const runningDropsRemaining = cardDropCountsByAppId.get(game.appid);
            
            return (
              <div
                key={game.appid}
                className={`game-card ${isRunning ? 'running' : isQueued ? 'queued' : ''} ${favoriteGames.includes(game.appid) ? 'favorited' : ''}`}
                title={`${favoriteGames.includes(game.appid) ? 'Remove from' : 'Add to'} Favorite Games (right-click)`}
                onContextMenu={event => {
                  event.preventDefault();
                  toggleFavoriteGame(game.appid);
                }}
              >
                <div className="game-image-container">
                  <GameCover game={game} />
                  <div className="game-gradient"></div>
                </div>
                <div className="game-info">
                  <div className="game-title" title={displayName}>{displayName}</div>
                  {favoriteGames.includes(game.appid) && <Star className="game-favorite-icon" size={13} fill="currentColor" aria-label="Favorite game" />}
                  
                  {isRunning && session ? (
                    <div className="game-timer">
                      <Clock size={12} /> {formatTimer(session.elapsedSeconds || 0)}
                      {game.playtimeMinutes > 0 && <span className="game-timer-total"> · {formatPlaytime(game.playtimeMinutes)} total</span>}
                    </div>
                  ) : (
                    <div className="game-timer">
                      <Clock size={12} /> {game.playtimeMinutes ? formatPlaytime(game.playtimeMinutes) : 'Not played'}
                    </div>
                  )}

                  <div className="game-subtext">
                    {isRunning
                      ? Number.isSafeInteger(runningDropsRemaining)
                        ? `${runningDropsRemaining} card drop${runningDropsRemaining === 1 ? '' : 's'} remaining`
                        : 'Idling now'
                      : !isSearching && activeTab === 'cards'
                        ? Number.isSafeInteger(game.cardDropsRemaining)
                          ? `${game.cardDropsRemaining} card drop${game.cardDropsRemaining === 1 ? '' : 's'} remaining`
                          : 'Card drops remaining'
                      : !isSearching && activeTab === 'recent'
                        ? formatLastPlayed(game)
                        : game.installed
                          ? 'Installed locally'
                          : game.source === 'history'
                            ? 'Play history'
                            : game.source === 'library'
                              ? 'Steam library'
                              : 'Steam Store'}
                  </div>

                  {isRunning ? (
                    <button className="manage-btn active" onClick={(e) => { e.stopPropagation(); handleStopRun(game.appid); }}>Stop</button>
                  ) : (
                    <div className={`game-actions ${activeTab === 'cards' ? '' : 'single-action'}`}>
                      <button
                        className="manage-btn"
                        disabled={isAnyQueueActive || isQueueStarting}
                        title={isAnyQueueActive || isQueueStarting ? 'Stop the active card-drop run before starting another game' : 'Start idling'}
                        onClick={(e) => { e.stopPropagation(); handleStartRun(game.appid, sessionName); }}
                      >
                        Start
                      </button>
                      {activeTab === 'cards' && (
                        <button
                          className="manage-btn queue-btn"
                          disabled={isQueued || queueCurrentAppId === game.appid}
                          onClick={(e) => { e.stopPropagation(); handleQueueGame(game); }}
                        >
                          <ListPlus size={14} /> {isQueued || queueCurrentAppId === game.appid ? 'Queued' : 'Queue'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {pageCount > 1 && (
          <nav className="page-navigation" aria-label={`${pageTitle} pages`}>
            <button type="button" className="page-nav-btn" aria-label="Previous page" title="Previous page" disabled={safeGamePage <= 1} onClick={() => setGamePage(safeGamePage - 1)}>
              <span aria-hidden="true">&lsaquo;</span>
            </button>
            <div className="page-number-row">
              {paginationItems.map(item => typeof item === 'number' ? (
                <button
                  type="button"
                  key={item}
                  className={`page-number ${safeGamePage === item ? 'active' : ''}`}
                  aria-current={safeGamePage === item ? 'page' : undefined}
                  aria-label={`Page ${item}`}
                  onClick={() => setGamePage(item)}
                >
                  {item}
                </button>
              ) : (
                <span key={item} className="page-ellipsis" aria-hidden="true">&hellip;</span>
              ))}
            </div>
            <button type="button" className="page-nav-btn" aria-label="Next page" title="Next page" disabled={safeGamePage >= pageCount} onClick={() => setGamePage(safeGamePage + 1)}>
              <span aria-hidden="true">&rsaquo;</span>
            </button>
          </nav>
        )}
        
        {filteredGames.length > gamePageSize && (
          <div className="footer-actions">
            <span className="footer-summary">Showing {pageStart}&ndash;{pageEnd} of {filteredGames.length} games</span>
          </div>
        )}
          </>
  );
}
