# Changelog

## [Unreleased]

## [2.4.0] - 2026-12-23

### Added

- Sleep timer, and a "stop after this episode" option. Both are in Settings under Playback.
- Playback pauses when the screen locks or the machine goes to sleep. On by default, you can turn it off.
- Watch stats window (Ctrl+Shift+W): total time, most watched, streaks and a breakdown by weekday.
- Each profile has its own playback speed, subtitle and skip settings now.
- Trakt scrobbling. It's off by default and still experimental, and you need your own client ID and secret from trakt.tv.

### Changed

- Updated Electron from 39 to 44.
- The hardware acceleration setting actually does something now. It needs a restart.

### Fixed

- Switching profiles keeps each one logged in.
- The app waits for Widevine on startup, so the first launch doesn't open a player that can't play anything.
- Watching a few episodes in a row shows up as separate entries in the history, and the last one gets saved when you quit.
- The "Selector Warning" popup no longer shows up just because the player controls were hidden.

## [2.3.0] - 2026-10-30

### Added

- MPRIS integration: media keys, `playerctl`, and GNOME/KDE media widgets can now see and control playback (play/pause/seek), Linux only. Toggle in Settings under Integrations.
- MPRIS now shows the series, the season and episode number and the episode name instead of just "Netflix". Shows split into parts rather than seasons get the episode on its own, the way Netflix shows it.
- MPRIS Next skips to the next episode, so the next-track button in a media widget and `playerctl next` both work.
- Window open, list item, and status banner animations across Settings, History, Keybinds, Profiles, Queue, and Watch Party, with `prefers-reduced-motion` respected
- Loading spinners on async buttons (update check, rollback, selector diagnostics, Watch Party host/join)

### Fixed

- MPRIS published an invalid `mpris:trackid`: it was built from the player name, and the hyphen in `netflix-linux` is not legal in a D-Bus object path. The bus closed the connection on the malformed message, so metadata never arrived and the player sat dead in media widgets.
- MPRIS advertised the desktop entry as `Netflix`, but the installed file is `netflix-linux.desktop`, so shells could not find the app and showed the player with no icon.
- MPRIS ran the title, the episode number and the episode name together into one string ("LupinE3Chapter 3"). `innerText` on Netflix's title block returns no separator between the children, so it is read a child at a time now.
- MPRIS fell back to "Netflix" for the artist and the album at the same time, which read as "Netflix Netflix" in a widget.
- MPRIS dropped back to "Netflix" whenever a poll found no title, instead of keeping what it already knew.
- MPRIS sat at Playing with a junk title while you browsed, because the browse and title pages autoplay billboard trailers and any page with a video counted as playback. It needs a /watch/ page now.
- Discord Rich Presence and the watch history recorded no episode number. The three selectors they read were all gone from the player, so both had been storing null: of the 62 entries in one real history, not one carried a number. The episode number and name come from the player's title block now. Netflix no longer puts the season there, so that stays empty.
- Discord Rich Presence threw away the episode number unless a season number came with it, which it usually does not. It shows `E1 - Pilot` now, or `S1·E1 - Pilot` when both are known.
- The watch queue's dedupe collapsed unrelated items. Anything added without a URL was stamped with Netflix's home URL, and the dedupe keyed on that, so a queue holding three different shows added that way kept one of them.
- Hover-card titles were mangled before being saved to the queue: a space went in at every letter/digit boundary, turning "Se7en" into "Se 7 en".
- The selector health check warned about outdated selectors on every launch, when nothing was playing and the skip buttons were legitimately absent. It now only judges selectors that should be present, and only while something is playing.
- The desktop entry's StartupWMClass said Netflix while the window's app_id is netflix-linux, so the two could not be matched up.

## [2.2.0] - 2026-08-07

### Added

- Watch Party: sync play/pause/seek and text chat with friends over a direct P2P connection (PeerJS), star topology with the host as room code — no server to run
- Watch Party host migration: if the host disconnects, the party elects a new host from the existing roster and everyone reconnects automatically instead of the party just ending
- Subtitle customization: size, font, color, background/opacity, edge style, and vertical position, with live preview in Settings
- Selector health check for subtitles, same idea as the auto-skip one
- Subtitle DOM selectors moved into `selectors.json` with the skip-button ones
- Screenshot format setting (PNG/JPEG) with a quality slider for JPEG

### Fixed

- `screenshotFormat`/`screenshotQuality` settings existed but were silently ignored — screenshots always saved as PNG regardless of what was configured
- Watch Party's room join had no timeout, so a mistyped or dead room code would hang forever with no feedback

### Security

- Removed `unsafe-inline` from the script-src CSP on every window (settings, history, keybinds, profiles, queue) by extracting inline scripts to external files and replacing inline `onclick` handlers with event listeners

## [2.1.0] - 2026-05-02

### Added

- Auto-update controls with stable/beta channels, release browsing, rollback links, and background downloads
- Session restore prompt on startup plus a manual restore action in settings
- Selector health diagnostics with JSON export
- Advanced watch queue controls: hover-card add button, search, drag reorder, dedupe, pin, and play-next
- Theme packs and compact mode for app windows
- Crash-safe mode after repeated unclean exits
- E2E smoke tests for critical flows
- Import/export for settings
- Community health docs for contributors and pull requests

### Fixed

- Discord RPC now looks for Linux IPC sockets more reliably and backs off reconnects instead of hammering
- Watch history ignores browse pages, tracks paused time correctly, and finalizes sessions on cleanup
- Screenshot sound and capture are debounced to avoid duplicates
- Settings side effects only re-apply when values actually changed

### Changed

- Settings window now exposes update, diagnostics, restore, appearance, and safety controls in one place
- Renderer queue integration can add titles directly from Netflix hover cards
- Child windows inherit the selected theme and compact mode after load
- Main process startup now tracks crash state and can enter safe mode automatically
- Stats overlay can include connection and drop-rate data alongside the existing playback stats

## [2.0.1] - 2026-02-21

Stability and polish update.

### What Changed

- Improved main process safety defaults
- Added icon fallbacks to avoid missing resource issues
- Fixed WindowManager test handle leak
- Cleaned settings window messaging/wording
- Updated docs for discoverability:
  - README roadmap + "Help This Project Grow"
  - Better contribution/discoverability notes
- Added new release media:
  - UI demo GIF
  - Settings screenshot
  - History screenshot

### Notes

- No intentional breaking changes
- Linux packages included: AppImage, pacman, deb.

## [2.0.0] - 2025-07-12

Built this over a few months as a personal project, figured I'd clean it up and share.

### What Works

- **DRM support** via Castlabs Electron (works on Linux without browser hassles)
- **Discord Rich Presence** - show what you're watching
- **Multi-profile support** - separate Netflix accounts per session
- **Watch history tracking** - export to CSV/JSON/TXT
- **Auto-skip** intros, recaps, credits
- **Screenshot capture** (F12) with sound effects
- **Picture-in-Picture** mode
- **Speed controls** 0.25x to 4x
- **Health reminders** for when you've been binging too long
- **Stats overlay** with real-time video metrics
- **Customizable keyboard shortcuts**
- **Queue management**
- **Wayland and tiling WM support** (tested on Hyprland, i3, bspwm)

### Privacy

- No tracking by default
- Crash reporting is opt-in only (uses Sentry with PII stripping)
- Anonymous IDs only
- Home paths are sanitized in logs

### Known Issues

- Some window features need extra setup on Wayland
- Screenshot sound needs `paplay`, `pw-play`, or `canberra-gtk-play`
- Discord RPC only works with desktop client

### Thanks

- Castlabs for Electron with Widevine
- Everyone who filed issues during testing

---

If you find bugs, [open an issue](https://github.com/u61d/netflix-linux/issues). PRs welcome but read CONTRIBUTING.md first.
