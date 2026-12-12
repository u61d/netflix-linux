const { powerSaveBlocker } = require('electron');
const { isWatchUrl } = require('../../shared/watchUrl');

// Chromium only inhibits the screensaver for fullscreen video, and not
// reliably on Wayland, so a windowed episode blanks halfway through.
//
// The preload stops sending player:update once the <video> is gone, so
// silence has to count as stopped too.
const STALE_MS = 5000;

class ScreenWakeLock {
  constructor(ctx) {
    this.ctx = ctx;
    this.blockerId = null;
    this.staleTimer = null;
  }

  isHeld() {
    return this.blockerId !== null && powerSaveBlocker.isStarted(this.blockerId);
  }

  onPlayerUpdate(payload) {
    const watching = Boolean(payload?.playing && isWatchUrl(payload.url));
    if (!watching || !this.ctx.store.get('keepScreenAwake', true)) {
      this.release();
      return;
    }

    if (!this.isHeld()) {
      try {
        this.blockerId = powerSaveBlocker.start('prevent-display-sleep');
      } catch (error) {
        this.blockerId = null;
        this.ctx.logger.warn('Could not inhibit the screensaver:', error.message);
        return;
      }
    }

    clearTimeout(this.staleTimer);
    this.staleTimer = setTimeout(() => this.release(), STALE_MS);
  }

  release() {
    clearTimeout(this.staleTimer);
    this.staleTimer = null;
    if (this.blockerId === null) return;
    if (powerSaveBlocker.isStarted(this.blockerId)) powerSaveBlocker.stop(this.blockerId);
    this.blockerId = null;
  }

  applySetting() {
    if (!this.ctx.store.get('keepScreenAwake', true)) this.release();
  }

  cleanup() {
    this.release();
  }
}

ScreenWakeLock.STALE_MS = STALE_MS;

module.exports = ScreenWakeLock;
