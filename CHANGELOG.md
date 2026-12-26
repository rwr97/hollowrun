# Changelog

All notable user-facing changes to HollowRun are documented here.

## Unreleased

## 2.3.0 - 2026-12-26

### Added

- Added Appearance settings for light mode and a customizable accent color, including a reset to the default blue and automatic text contrast.
- Added a setting to hide Steam profile backgrounds, mini-profile backgrounds, and avatar frames together.

### Changed

- Updated the app styling, HollowRun logo, and Windows title-bar controls to match light mode without changing the selected accent color.

## 2.2.6 - 2026-12-24

### Changed

- Raised the minimum Node.js version for source builds to 22.22.2 on Node 22, 24.15.0 on Node 24, or 26.0.0 and newer.

### Fixed

- Updated root, backend, and frontend npm dependencies to address reported security advisories.

## 2.2.5 - 2026-12-18

### Fixed

- Stops the queue from launching extra Steam workers

## 2.2.4 - 2026-12-18

### Fixed

- Prevented manual card-drop polling from starting helper workers when Auto-stop is disabled.
- Auto-accept no longer recycles its watcher while idle sessions are active, avoiding overlapping Steam client work and persistent Windows wait cursors.

## 2.2.3 - 2026-12-18

### Fixed

- Prevented background idle and friend-invite work from leaving the Electron window on a wait/progress cursor after startup.

## 2.2.2 - 2026-12-17

### Added

- Added a saved Auto-stop card drops toggle to the running-games panel. When enabled, eligible games stop after their remaining card drops are collected.
- The running-games panel is available throughout the app except Settings; selected card-drop games are shown only in Games With Cards.

### Changed

- Card-drop selections now start together up to the 32-game limit. Larger selections run in batches and continue as each batch finishes; the separate one-by-one start action was removed.

## 2.2.1 - 2026-12-14

### Fixed

- Windows startup now detects a missing .NET 10 x64 Desktop Runtime and shows an in-app download notice in both packaged and development builds.

## 2.2.0 - 2026-12-13

### Added

- Added an in-app feedback form that sends bug reports and feature requests directly to Sentry. Reports can include up to three images or MP4 clips up to 15 seconds, with a two-submission-per-installation hourly limit.

## 2.1.0 - 2026-12-13

### Changed

- Settings Updates links to the HollowRun home page instead of the GitHub repository.
- Send test report lives under Maintenance, below Clear app cache and restart.

### Fixed

- After HollowRun finishes launching, background work no longer shows a Windows busy/loading mouse cursor. Launch and update loading screens are unchanged.
- Maintenance action buttons align with the Updates button row.

## 2.0.11 - 2026-12-11

### Fixed

- Auto accept friend invites keeps checking in the background after it is turned on. Brief Steam client blips and watcher stdin EOF no longer stop the watcher until you toggle the setting again.
- Windows installer and portable build artifacts use hyphenated names (`HollowRun-Setup-<version>.exe`, `HollowRun-<version>.exe`) so GitHub auto-update downloads match `latest.yml` and no longer 404.

## 2.0.10 - 2026-12-10

### Fixed

- Update available and update ready prompts show again on launch and from Settings. HollowRun no longer skips the confirm dialog when the app URL includes a trailing slash.

## 2.0.9 - 2026-12-10

### Added

- Added a Profile section for account-local Steam profile controls.
- Added an Auto accept friend invites switch in Profile. It is off by default. While HollowRun is open, it accepts incoming Steam friend invites for the active account and leaves sent invites alone.
- Added a popup on the Auto accept setting that lists friends HollowRun most recently auto-accepted for the active account.
- Auto accept friend invites checks about every 5 seconds while HollowRun is open, and accepts pending invites as soon as they are found.
- Added a Clear list action on the Recently accepted popup that wipes HollowRun’s auto-accept history for the active Steam account.

### Fixed

- Restored Total Time on the library stats row. HollowRun again reads Steam’s local playtime from UTF-16 `localconfig.vdf` files and same-line VDF braces, so the all-time library hours no longer stay stuck at 0h.
- Background Auto accept friend invite checks no longer show a busy/loading mouse cursor or a Checking status. Polls stay silent even if the interval is set very low.
- Auto accept friend invites uses one long-lived watcher process instead of spawning a worker on every poll, so Windows no longer flashes a wait cursor every few seconds.

## 2.0.8 - 2026-12-08

### Added

- Added an Automatic updates switch in Settings. It is on by default. Turn it off to check for a new version only when you choose.

### Changed

- HollowRun asks you to confirm before it downloads a new version, and asks again before it installs. Closing the app no longer installs an update.
- After an update is installed, the next startup says the new version is installed and shows its release notes.

### Fixed

- Quitting HollowRun stops idle workers and clears Steam's in-game status instead of leaving games running.
- Stop and Stop All shut the Steamworks session down on Windows, so Steam leaves in-game promptly.
- Achievement counts, icons, and lock or unlock actions request current stats before they read or write.
- Loading achievements for a game that is already idling uses the live idle worker instead of a second Steamworks client.
- Counter-Strike (AppID 10) appears in the library, favorites, card drops, and Achievement Manager. Spacewar and the Steamworks redistributables stay hidden.
- Card drops, achievements, and profile backgrounds use the Steam account that is signed in, and no longer fall back to the previous account when Steam is closed.
- Steam profile backgrounds, including animated ones, fit inside the window. The mini-profile card still fills its frame.

## 2.0.7 - 2026-11-26

### Fixed

- Restored Counter-Strike 2 in Achievement Manager when Steam local metadata reports its internal `appid_730` placeholder instead of the game title.
- Fixed achivements manager running game without need

## 2.0.6 - 2026-11-25

### Fixed

- Portable update checks now fall back to GitHub release metadata when the optional `portable-update.json` asset is missing, including the published portable asset's SHA-256 digest.
- Added a one-time startup notice after updates with the new version and GitHub release notes.

## 2.0.5 - 2026-11-25

### Added

- Added launch-time update checks and background downloads for installer and portable builds, a manual Settings check with current-version feedback, a restart prompt, and a release-page link for manual downloads.
- Added a Settings maintenance action to clear cached app data and restart HollowRun.

### Changed

- Reordered the Settings sections so privacy, updates, and maintenance controls are easier to follow.
- Portable update checks fall back to GitHub release metadata when a release does not include the optional manifest, including the published 2.0.5 asset naming and SHA-256 digest.

### Removed

- Removed the Achievements watchlist, Watched tab, and right-click watch controls follwing a bug that was running games in redondence

## 2.0.4 - 2026-11-20

### Added

- Added the Achievement Manager, backed by the running Steam client, with per-game completion progress and achievement icons.
- Added per-achievement and per-game bulk lock/unlock actions in Achievement Manager edit mode, including confirmations and an in-app ranking-site safety notice.
- Added Favorite Games to the main navigation, with account-local favorites that can be toggled by right-clicking game cards.

## 2.0.3 - 2026-10-17

### Added

- Added an on-demand card-drop refresh action in the Games view.

### Changed

- Keep existing card-drop results visible while a refresh is running.
- Show each running game's total Steam playtime alongside its current session timer.

## 2.0.2 - 2026-10-14

### Fixed

- Show and refresh card-drop counts for manually started games while they are idling, not only for card-queue sessions.

## 2.0.1 - 2026-08-28

### Fixed

- Refresh the displayed Steam name from the current public Steam profile instead of stale local login metadata.

## 2.0.0 - 2026-08-25

### Changed

- Isolated frontend utilities, artwork, and Settings UI from the main application component for simpler maintenance and direct testing.
- Removed backend tests and duplicate frontend source artwork from packaged application files.
- Made production source-map uploads explicitly opt-in, even when Sentry credentials are present locally.
- Prevented Steam helper processes from inheriting HollowRun authentication, data-path, Electron, and crash-reporting environment variables.
- Made cached library metadata and hidden-ghost configuration writes atomic.
- Consolidated settings, window-state, cache, and hidden-ghost persistence around one atomic JSON writer.
- Consolidated Electron startup probes around one authenticated, size-bounded local-service client.
- Completed the build and verification command guide.

### Fixed

- Restored the complete root test suite and added frontend regression coverage.
- Enabled undefined-variable linting for the mixed browser and Node frontend toolchain.
- Fixed packaged game workers being prepared inside the read-only ASAR instead of writable application data.
- Fixed persisted card-drop queues silently failing to restore.
- Fixed Recent Games crashing when its extracted timestamp helper was not imported.
- Prevented a late worker exit or startup timeout from removing a newer session for the same AppID.
- Bounded idle-worker startup output and improved errors when worker preparation fails.
- Reused unchanged per-game worker files so a quick restart does not rewrite a worker that is still exiting.
- Extended crash-report privacy filtering to redact Windows, macOS, and Linux user-directory paths in renderer reports.
- Restored the packaged startup logo and window icon by pointing them at the compiled frontend assets.
- Added a fail-closed startup handler for unexpected Electron initialization errors.

## 1.2.14 - 2026-08-22

### Added

- Added the Windows setup installer for the first time, alongside the portable executable.

### Changed

- Enabled ASAR packaging and unpacked the native Steam worker where Windows can execute it.
- Improved startup speed, splash progress, local-service readiness checks, and single-instance handling.
- Improved packaged custom-status worker discovery and portable application relaunching.

### Fixed

- Fixed normal game sessions failing to start from a packaged ASAR build by moving temporary workers into writable application data.
- Fixed the application closing during a slow second-stage startup.
- Fixed restart from Settings for portable builds.
- Fixed custom status failing to launch in packaged builds.
- Improved local port-conflict reporting and stale-process handling.

## 1.2.13 - 2026-08-22

### Added

- Added the Settings page.
- Added optional automatic crash reporting through Sentry, disabled by default.
- Added privacy filtering and an explanation of what crash reports contain.
- Added production source-map support for readable crash reports.

### Changed

- Limited the test-report action to development builds.
- Required a restart when changing native crash-monitoring state.

## 1.2.12 - 2026-08-21

### Added

- Added the opt-in custom Steam **In-Game** status feature using a managed hidden ghost shortcut.
- Added setup and cleanup for Steam's local UI debugging marker.
- Added automatic reassertion of the custom status after another game launches.

### Changed

- Kept the managed shortcut hidden from the normal Steam Library after creation.
- Blocked AppID 480 from discovery, queues, API requests, and worker startup.

## 1.2.11 - 2026-08-15

### Changed

- Card-drop scanning now starts automatically when the connected Steam account becomes available.

## 1.2.10 - 2026-08-15

### Added

- Added streamed discovery of owned games with Steam trading-card drops remaining.
- Added sequential and bulk card-drop queues, supporting up to Steam's 32 simultaneous AppID limit.
- Added live card-drop count checks and automatic queue advancement.
- Added the active Steam profile's public avatar, full or animated background, mini-profile background, and avatar frame.
- Added account-specific ownership verification through the local Steam client.

### Changed

- Improved library metadata, local caching, search, recent-game history, and startup loading behavior.

## 1.2.9 - 2026-08-09

### Added

- Reintroduced the project as **HollowRun**, replacing the earlier IdleTool name and branding.
- Added the Electron desktop shell, native startup splash, portable packaging, window-state persistence, and synchronized versioning tools.
- Added local Steam library discovery, active-account verification, game metadata, search, and multi-session idling.

### Changed

- Removed committed build artifacts and moved generated dependencies, caches, and packages out of version control.
- Reworked the interface and backend around a zero-credential connection to the running Steam desktop client.

## 1.0.0 - 2026-08-07

### Added

- Initial IdleTool prototype with a local backend, web interface, Windows launcher, and isolated Steamworks worker.

Versions between 1.0.0 and 1.2.9 do not have distinct release snapshots in this
repository; their early development work is summarized under 1.2.9.
