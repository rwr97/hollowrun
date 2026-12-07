import { BRAND_LOGO } from '../app/constants.js';
import '../loading.css';

export function LoadingScreen({ isElectron }) {
  return (
      <div className={`loading-screen ${isElectron ? 'electron-window' : ''}`}>
        {isElectron && <div className="window-drag-region" aria-hidden="true" />}
        <div className="loading-content" role="status" aria-live="polite">
          <div className="loading-brand-mark" aria-hidden="true">
            <img src={BRAND_LOGO} alt="" className="loading-brand-logo" />
          </div>
          <div className="loading-copy">
            <strong>HollowRun</strong>
          </div>
          <div className="loading-progress" aria-hidden="true">
            <span />
          </div>
          <span className="loading-action">Reading your local Steam library...</span>
        </div>
      </div>
  );
}
