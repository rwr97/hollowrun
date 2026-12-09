import {
  Clock, X
} from 'lucide-react';

export function MainHeader({ app }) {
  const {
    sessions,
    activeTab,
    isStoreSearchPending,
    errorMessage,
    setErrorMessage,
    currentTime,
    isSettingsView,
    isProfileView,
    isAchievementsView,
    isSearching,
    filteredGames,
    pageTitle,
    cardDropSummary
  } = app;

  return (
    <>
        {errorMessage && (
          <div className="error-banner" role="alert">
            <span>{errorMessage}</span>
            <button type="button" aria-label="Dismiss error" onClick={() => setErrorMessage('')}><X size={16} /></button>
          </div>
        )}
        <header className="main-header">
          <div className="page-heading">
            <h1 className="page-title">{pageTitle}</h1>
            <div className="page-subtitle">
              {isSettingsView ? (
                <>Privacy, diagnostics, and application preferences</>
              ) : isProfileView ? (
                <>Steam profile controls for the active account</>
              ) : isAchievementsView ? (
                <>Manage Steam achievements from your running Steam client.</>
              ) : isSearching ? (
                <>{activeTab === 'cards' ? 'Within Games With Cards' : 'Across all game sections'} <span className="highlight">{isStoreSearchPending ? 'Checking Steam titles...' : `${filteredGames.length} games.`}</span></>
              ) : activeTab === 'cards' ? (
                <>Live Steam client card drops {cardDropSummary && <span className="highlight">{cardDropSummary}</span>}</>
              ) : activeTab === 'recent' ? (
                <>Newest local Steam play history <span className="highlight">{filteredGames.length} games.</span></>
              ) : activeTab === 'favorites' ? (
                <>Your locally saved favorites <span className="highlight">{filteredGames.length} games.</span></>
              ) : (
                <>Local Steam activity <span className="highlight">{sessions.length} games running.</span></>
              )}
            </div>
          </div>

          <div className="header-clock">
            <Clock size={14} />
            {currentTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
          </div>
        </header>
    </>
  );
}
