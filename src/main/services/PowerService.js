const { powerMonitor } = require('electron');

// Which powerMonitor events mean "the user has gone away" and which mean they
// are back. lock-screen and unlock-screen come from logind on Linux.
const AWAY_EVENTS = ['suspend', 'lock-screen'];
const BACK_EVENTS = ['resume', 'unlock-screen'];

/**
 * Pauses playback when the machine suspends or the screen locks.
 *
 * Window blur already does this for the auto-pause-on-blur setting, but
 * locking the screen does not blur the window, so an episode would keep
 * playing to an empty room. Resuming only un-pauses what this paused, which
 * PlaybackService tracks with its autoPaused flag.
 */
class PowerService {
  constructor(ctx) {
    this.ctx = ctx;
    this.listeners = [];
  }

  start() {
    if (this.listeners.length) return;
    if (!powerMonitor || typeof powerMonitor.on !== 'function') {
      this.ctx.logger.warn('powerMonitor unavailable; lock and suspend will not pause playback');
      return;
    }

    for (const event of AWAY_EVENTS) {
      this.listen(event, () => this.pause(event));
    }
    for (const event of BACK_EVENTS) {
      this.listen(event, () => this.resume(event));
    }

    this.ctx.logger.info('Power service started');
  }

  listen(event, handler) {
    powerMonitor.on(event, handler);
    this.listeners.push({ event, handler });
  }

  stop() {
    for (const { event, handler } of this.listeners) {
      try {
        powerMonitor.removeListener(event, handler);
      } catch (error) {
        this.ctx.logger.debug(`Could not detach ${event} listener: ${error.message}`);
      }
    }
    this.listeners = [];
  }

  enabled() {
    return this.ctx.store.get('pauseOnLock', true);
  }

  pause(reason) {
    if (!this.enabled()) return;
    this.ctx.logger.debug(`Pausing playback (${reason})`);
    this.ctx.getService('playback')?.pauseIfPlaying(reason);
  }

  resume(reason) {
    if (!this.enabled()) return;
    // resumeIfAutoPaused is a no-op unless we were the ones who paused, so a
    // video the user paused themselves stays paused
    this.ctx.getService('playback')?.resumeIfAutoPaused(reason);
  }

  cleanup() {
    this.stop();
  }
}

module.exports = PowerService;
