import express from 'express';
import fs from 'fs';
import path from 'path';
import {
  ALLOWED_HOSTS,
  ALLOWED_ORIGINS,
  BASE_URL,
  DIST_PATH,
  HOST,
  INSTANCE_TOKEN,
  PORT,
  assertDesktopRuntime
} from './config.js';
import { loadCache } from './game-info.js';
import { syncFriendInviteAutoAccept } from './friend-invites.js';
import { loadGhostConfig } from './ghost-presence.js';
import { loadProfilePreferences } from './profile-preferences.js';
import { registerRoutes } from './routes.js';
import { attachLifecycle } from './lifecycle.js';
import { runtime } from './runtime.js';

assertDesktopRuntime();
runtime.ghostConfig = loadGhostConfig();
runtime.profilePreferences = loadProfilePreferences();
loadCache();
syncFriendInviteAutoAccept();

const app = express();
app.disable('x-powered-by');

// The API controls local processes and reads local Steam metadata. Keep it
// accessible only through the local dashboard and reject DNS rebinding.
app.use((req, res, next) => {
  const host = req.get('host');
  const origin = req.get('origin');

  if (!ALLOWED_HOSTS.has(host)) {
    return res.status(403).json({ success: false, error: 'Invalid host' });
  }
  if (req.get('x-hollowrun-instance') !== INSTANCE_TOKEN) {
    return res.status(403).json({ success: false, error: 'Desktop authentication required' });
  }
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return res.status(403).json({ success: false, error: 'Invalid origin' });
  }

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (INSTANCE_TOKEN) res.setHeader('X-HollowRun-Instance', INSTANCE_TOKEN);
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; connect-src 'self'; img-src 'self' data: https://shared.fastly.steamstatic.com https://shared.akamai.steamstatic.com https://cdn.akamai.steamstatic.com https://store.cloudflare.steamstatic.com; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
  );
  next();
});

app.use(express.json({ limit: '32kb' }));

if (fs.existsSync(DIST_PATH)) {
  app.use(express.static(DIST_PATH));
}

registerRoutes(app);

app.get('*', (req, res) => {
  if (fs.existsSync(path.join(DIST_PATH, 'index.html'))) {
    res.sendFile(path.join(DIST_PATH, 'index.html'));
  } else {
    res.status(503).send('HollowRun backend is running, but the frontend build was not found.');
  }
});

const server = app.listen(PORT, HOST, () => {
  console.log(`HollowRun server running at ${BASE_URL}`);
});
attachLifecycle(server);
