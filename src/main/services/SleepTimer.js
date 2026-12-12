const NotificationService = require('../utils/notifications');
const { isWatchUrl, watchId } = require('../../shared/watchUrl');

const MINUTE = 60 * 1000;

const PRESETS = [
  { id: 'min15', label: '15 minutes', minutes: 15 },
  { id: 'min30', label: '30 minutes', minutes: 30 },
  { id: 'min45', label: '45 minutes', minutes: 45 },
  { id: 'min60', label: '60 minutes', minutes: 60 },
  { id: 'min90', label: '90 minutes', minutes: 90 },
  { id: 'ep1', label: 'End of this episode', episodes: 1 },
  { id: 'ep2', label: 'After 2 episodes', episodes: 2 },
];

function clock(timestamp) {
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

class SleepTimer {
  constructor(ctx) {
    this.ctx = ctx;
    this.notifier = new NotificationService(ctx);
    this.preset = null;
    this.deadline = null;
    this.timer = null;
    this.warningTimer = null;
    this.episodesLeft = 0;
    this.currentId = null;
    this.lastWatchedId = null;
    this.endedId = null;
  }

  isActive() {
    return this.preset !== null;
  }

  label() {
    if (!this.preset) return 'Off';
    if (this.preset.minutes) return `Pauses at ${clock(this.deadline)}`;
    return this.episodesLeft === 1
      ? 'Pauses after this episode'
      : `Pauses after ${this.episodesLeft} episodes`;
  }

  start(presetId) {
    const preset = PRESETS.find((p) => p.id === presetId);
    if (!preset) return false;

    this.clear();
    this.preset = preset;

    if (preset.minutes) {
      const ms = preset.minutes * MINUTE;
      this.deadline = Date.now() + ms;
      this.timer = setTimeout(() => this.fire(), ms);
      this.warningTimer = setTimeout(() => this.notify('Pausing in 1 minute'), ms - MINUTE);
    } else {
      this.episodesLeft = preset.episodes;
      this.currentId = this.lastWatchedId;
    }

    this.notify(this.label());
    this.refreshMenus();
    return true;
  }

  cancel() {
    if (!this.isActive()) return false;
    this.clear();
    this.notify('Off');
    this.refreshMenus();
    return true;
  }

  // keybind: off -> each preset in turn -> off
  cycle() {
    const next = this.preset ? PRESETS[PRESETS.indexOf(this.preset) + 1] : PRESETS[0];
    return next ? this.start(next.id) : this.cancel();
  }

  // Netflix rolls into the next episode by changing the /watch/ id without a
  // page load; a movie or a finale just ends, so both count
  onPlayerUpdate(payload) {
    const id = isWatchUrl(payload?.url) ? watchId(payload.url) : null;
    if (!id) return;
    this.lastWatchedId = id;
    if (!this.preset?.episodes) return;

    if (this.currentId === null) {
      this.currentId = id;
    } else if (id !== this.currentId) {
      const finished = this.currentId;
      this.currentId = id;
      // its end may already have been counted below
      if (this.endedId !== finished && this.countDown()) return;
    }

    const ended =
      !payload.playing && payload.duration > 0 && payload.position >= payload.duration - 1.5;
    if (ended && this.endedId !== id) {
      this.endedId = id;
      this.countDown();
    }
  }

  countDown() {
    this.episodesLeft -= 1;
    if (this.episodesLeft > 0) {
      this.refreshMenus();
      return false;
    }
    this.fire();
    return true;
  }

  async fire() {
    this.clear();
    this.refreshMenus();
    try {
      // not resumable, or auto-pause-on-blur would restart it on focus
      await this.ctx.getService('playback')?.pauseIfPlaying('sleep-timer', { resumable: false });
    } catch (error) {
      this.ctx.logger.error('Sleep timer could not pause:', error);
    }
    this.notify('Playback paused');
    this.ctx.logger.info('Sleep timer fired');
  }

  clear() {
    clearTimeout(this.timer);
    clearTimeout(this.warningTimer);
    this.timer = null;
    this.warningTimer = null;
    this.preset = null;
    this.deadline = null;
    this.episodesLeft = 0;
    this.currentId = null;
    this.endedId = null;
  }

  notify(body) {
    this.notifier.notify({ title: 'Sleep Timer', body, priority: 'high' });
  }

  refreshMenus() {
    this.ctx.getManager('menu')?.update();
    this.ctx.getManager('tray')?.update();
  }

  // menu entry shared by the app menu and the tray
  menuItem() {
    return {
      label: this.isActive() ? `Sleep Timer (${this.label()})` : 'Sleep Timer',
      submenu: [
        ...PRESETS.map((preset) => ({
          label: this.preset === preset ? `✓ ${preset.label}` : preset.label,
          click: () => this.start(preset.id),
        })),
        { type: 'separator' },
        { label: 'Turn Off', enabled: this.isActive(), click: () => this.cancel() },
      ],
    };
  }

  cleanup() {
    this.clear();
  }
}

SleepTimer.PRESETS = PRESETS;

module.exports = SleepTimer;
