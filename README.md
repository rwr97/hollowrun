# HollowRun

HollowRun is a Windows desktop application for managing local Steam idling sessions, available as an installer or portable executable. It connects to the Steam client already running on the computer and does not request Steam credentials, Steam Guard codes, or an in-app sign-in.

<img src="https://rwr97.github.io/hollowrun/assets/Screenshot%202026-12-10%20113918.png" alt="HR">

## Navigation

<nav>
<ul>
  <li><a href="#features">Features</a>
    <ul>
      <li><a href="#installed-games-and-play-history">Installed games and play history</a></li>
      <li><a href="#owned-games-search">Owned games search</a></li>
      <li><a href="#card-drop-discovery">Card-drop discovery</a></li>
      <li><a href="#card-drop-refresh">Card-drop refresh</a></li>
      <li><a href="#card-drop-queue">Card-drop queue</a></li>
      <li><a href="#playtime-and-session-timer">Playtime and session timer</a></li>
      <li><a href="#achievement-manager">Achievement Manager</a></li>
      <li><a href="#favorite-games">Favorite Games</a></li>
      <li><a href="#custom-in-game-status">Custom In-Game status</a></li>
      <li><a href="#steam-profile-appearance">Steam profile appearance</a></li>
      <li><a href="#profile-controls-and-friend-invites">Profile controls and friend invites</a></li>
      <li><a href="#crash-reporter">Crash reporter</a></li>
    </ul>
  </li>
  <li><a href="#download">Download</a></li>
</ul>
</nav>

## Features

- <a id="installed-games-and-play-history"></a>Reads the active account's installed games and local Steam play history.
- <a id="owned-games-search"></a>Searches and displays verified games owned by the active Steam account.
- <a id="card-drop-discovery"></a>Streams games with Steam trading-card drops remaining into the interface as each badge page is scanned.
- <a id="card-drop-refresh"></a>Refreshes card-drop results on demand while keeping the current results visible during a scan.
- <a id="card-drop-queue"></a>Runs the card-drop queue sequentially or starts up to Steam's 32-AppID limit together; later overflow stays queued.
- <a id="playtime-and-session-timer"></a>Shows total Steam playtime alongside the current session timer for running games.
- <a id="achievement-manager"></a>Includes an Achievement Manager that reads achievement progress and icons through the active Steam client, with individual and bulk edit controls and ranking-site risk warnings.
- <a id="favorite-games"></a>Lets you save account-local Favorite Games from any game section with a right-click, then browse them from the dedicated Favorite Games section.
- <a id="custom-in-game-status"></a>Provides an opt-in custom "In-Game" status through a managed hidden Steam shortcut.
- <a id="steam-profile-appearance"></a>Displays the active account's current public avatar, full or animated background, animated mini-profile background, and animated avatar frame when available.
- <a id="profile-controls-and-friend-invites"></a>Includes a Profile section with account-local controls, starting with an opt-in Auto accept friend invites switch for the active Steam account. While HollowRun is open, it quietly accepts incoming invites, shows recently accepted friends in a popup, and can clear that list.
- <a id="crash-reporter"></a>Provides an opt-in, disabled-by-default crash reporter with privacy-filtered diagnostics.

## Requirements

- Windows 10 or Windows 11.
- Steam desktop client running with an account signed in before HollowRun starts.
- Node.js 22.12 or newer to build from source.
- .NET 10 SDK to build the worker and splash projects.
- .NET 10 Desktop Runtime to run the packaged worker and splash helper.

## Experimental custom In-Game label

Open the expandable Steam profile menu in HollowRun and choose **Enable hidden ghost**. This opt-in creates Steam's `.cef-enable-remote-debugging` marker, so Steam must be restarted once. Local Steam UI debugging remains enabled while that marker is installed; disable the feature from the same menu to remove HollowRun's marker and managed shortcut.

When applied, HollowRun creates or updates a non-Steam shortcut, moves it into Steam's Hidden collection, and runs a heartbeat-only helper under the chosen label. It is intended for Friends & Chat. Steam may still show the real Steam game on the public Community profile, and the shortcut remains visible under Hidden Games or in some running-game surfaces.

## Build

Install dependencies and create the installer and portable executable:

```powershell
npm.cmd ci
npm.cmd run setup
npm.cmd run build
```

The outputs are written to `dist-electron\HollowRun Setup <version>.exe` and
`dist-electron\HollowRun <version>.exe`. See [COMMANDS.MD](COMMANDS.MD) for the
complete build notes.

## Updates

Windows installer and portable builds can check GitHub Releases for a newer
version. **Settings → Updates → Automatic updates** is on by default. HollowRun
then checks when it starts. It asks you to confirm before downloading, and asks
again before installing. Closing HollowRun does not install an update. Turn
automatic updates off to check only when you choose. **Check for updates**
still waits for the same confirmation. After you install an update, the next
startup says the new version is installed and shows its GitHub release notes.
The portable build replaces its executable at the same location only after you
confirm. **View releases** remains available for manual downloads. Settings also
includes a maintenance action that clears cached app data and restarts
HollowRun while preserving preferences and local favorites.

The first updater-enabled release is 2.0.5, which is newer than the previous
2.0.4 release so existing installs can discover it.

Crash reporting requires a Sentry project DSN. Readable production React stacks
also require CI-only source-map credentials and an explicit
`SENTRY_UPLOAD_SOURCEMAPS=true` build setting; local builds never upload by default.

## Project structure

- `backend/` — local API, Steam library discovery, metadata, and worker management.
- `frontend/` — React interface compiled into the Electron application.
- `HollowRun.Worker/` — isolated Steamworks worker used for an active AppID.
- `HollowRun.Splash/` — native startup splash for the portable build.
- `scripts/` — versioning, branding, and portable-build preparation.
- `electron-main.cjs` — Electron application lifecycle and local backend startup.

Generated dependencies, caches, publish folders, and packaged output are intentionally excluded from Git.

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for release history and pending changes.

## Download

https://rwr97.github.io/hollowrun/

## Site

The project page lives in [`docs/`](docs/) and is meant for GitHub Pages
(`Settings → Pages → Deploy from a branch → /docs`).
Once enabled it serves at [rwr97.github.io/hollowrun](https://rwr97.github.io/hollowrun/).
