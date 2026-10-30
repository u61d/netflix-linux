const NotificationService = require('../utils/notifications');

// How close to the end counts as "this episode is over". Netflix cuts to the
// next-episode card before the video technically ends, and durations drift by
// a fraction of a second, so an exact comparison would never fire.
const END_OF_EPISODE_SECONDS = 5;

/**
 * Stops playback after a set number of minutes, or at the end of whatever is
 * playing now.
 *
 * The episode mode needs to know where playback is up to, which the renderer
 * already reports once a second, so it is fed from the same player:update
 * that Discord and the watch history use rather than polling again.
 */
class SleepTimer {
  constructor(ctx) {
    this.ctx = ctx;
    this.timer = null;
    this.endsAt = null;
    this.stopAfterEpisode = false;
    this.armedForKey = null;
    this.notifier = new NotificationService(ctx);
  }

  /** @param {number} minutes */
  startTimer(minutes) {
    const safeMinutes = Math.max(1, Math.min(600, Math.round(Number(minutes) || 0)));
    this.cancel();

    this.endsAt = Date.now() + safeMinutes * 60000;
    this.timer = setTimeout(() => this.fire(`after ${safeMinutes} minutes`), safeMinutes * 60000);
    this.ctx.logger.info(`Sleep timer set for ${safeMinutes} minutes`);

    return this.status();
  }

  /**
   * Arms the episode mode. The episode playing when this is called is the one
   * it waits for, so starting it near the end of an episode does not trip on
   * the one after.
   */
  armStopAfterEpisode(key = null) {
    this.cancelTimer();
    this.stopAfterEpisode = true;
    this.armedForKey = key;
    this.ctx.logger.info('Sleep timer armed: stopping after this episode');

    return this.status();
  }

  cancel() {
    this.cancelTimer();
    this.stopAfterEpisode = false;
    this.armedForKey = null;
    return this.status();
  }

  cancelTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.endsAt = null;
  }

  status() {
    return {
      active: Boolean(this.timer) || this.stopAfterEpisode,
      mode: this.timer ? 'timer' : this.stopAfterEpisode ? 'episode' : null,
      endsAt: this.endsAt,
      minutesLeft: this.endsAt ? Math.max(0, Math.ceil((this.endsAt - Date.now()) / 60000)) : null,
    };
  }

  /** Fed from the renderer's player:update. */
  onPlayerUpdate(player) {
    if (!this.stopAfterEpisode || !player) return;

    const key = this.episodeKey(player);
    if (this.armedForKey === null) {
      this.armedForKey = key;
      return;
    }

    // Netflix rolled into the next episode on its own, which is the thing we
    // were waiting to prevent going any further than.
    if (key !== this.armedForKey) {
      this.fire('next episode started');
      return;
    }

    const { position, duration } = player;
    if (!Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0) return;
    if (duration - position <= END_OF_EPISODE_SECONDS) {
      this.fire('end of episode');
    }
  }

  episodeKey(player) {
    return [player.title || '', player.season ?? '', player.episode ?? '', player.url || ''].join(
      '|'
    );
  }

  fire(reason) {
    this.cancel();
    this.ctx.logger.info(`Sleep timer stopping playback (${reason})`);
    this.ctx.getService('playback')?.pauseIfPlaying('sleep-timer');
    this.notifier.notify({
      title: 'Sleep timer',
      body: `Playback paused (${reason})`,
      priority: 'high',
    });
  }

  cleanup() {
    this.cancelTimer();
  }
}

module.exports = SleepTimer;
