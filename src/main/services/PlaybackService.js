const { SPEEDS } = require('../../config/constants');
const { PLAYER_SELECTORS } = require('../../config/selectors');
const NotificationService = require('../utils/notifications');

class PlaybackService {
  constructor(ctx) {
    this.ctx = ctx;
    this.lastAppliedContent = null;
    this.notifier = new NotificationService(ctx);
    this.speedNotificationTimer = null;
    this.lastSpeedNotification = null;
    this.autoPaused = false;
    this.restoreInFlight = false;
  }

  async setSpeed(speed) {
    const win = this.ctx.getMainWindow();
    if (!win) {
      this.ctx.logger.error('setSpeed: No main window');
      return false;
    }

    const safeSpeed = Math.max(0.25, Math.min(4, speed));

    const script = `
      (function() {
        const video = document.querySelector('video');
        if (!video) return { error: 'No video element found' };
        
        try {
          video.playbackRate = ${safeSpeed};
          return { 
            success: true,
            speed: video.playbackRate
          };
        } catch (e) {
          return { error: e.message };
        }
      })();
    `;

    try {
      const result = await win.webContents.executeJavaScript(script, true);

      if (result.error) {
        this.ctx.logger.error('Playback speed error:', result.error);
        return false;
      }

      if (result.success) {
        this.ctx.store.set('playbackSpeed', safeSpeed);

        this.scheduleSpeedNotification(safeSpeed, speed);

        this.ctx.logger.info(`Playback speed set to ${safeSpeed}x`);

        const menuManager = this.ctx.getManager('menu');
        if (menuManager) {
          menuManager.update();
        }

        return true;
      }
    } catch (error) {
      this.ctx.logger.error('setSpeed exception:', error);
      return false;
    }
  }

  cycleSpeed(direction = 1) {
    const current = this.ctx.store.get('playbackSpeed', 1.0);
    const currentIndex = SPEEDS.indexOf(current);

    let newIndex;
    if (currentIndex === -1) {
      newIndex = SPEEDS.findIndex((s) => s >= current);
      if (newIndex === -1) newIndex = SPEEDS.length - 1;
    } else {
      newIndex = currentIndex + direction;
      if (newIndex < 0) newIndex = 0;
      if (newIndex >= SPEEDS.length) newIndex = SPEEDS.length - 1;
    }

    return this.setSpeed(SPEEDS[newIndex]);
  }

  autoApplySpeed(playerData) {
    if (!playerData || !playerData.title) return;

    this.persistSessionState(playerData);

    const desiredSpeed = this.ctx.store.get('playbackSpeed', 1.0);
    if (desiredSpeed === 1.0) {
      this.lastAppliedContent = null;
      return;
    }

    const parts = [playerData.title];
    if (Number.isInteger(playerData.season)) parts.push(`S${playerData.season}`);
    if (Number.isInteger(playerData.episode)) parts.push(`E${playerData.episode}`);
    const key = parts.join('|');

    if (!key || key === this.lastAppliedContent) return;

    this.lastAppliedContent = key;

    setTimeout(() => {
      this.setSpeed(desiredSpeed);
    }, 500);
  }

  scheduleSpeedNotification(safeSpeed, requestedSpeed) {
    if (requestedSpeed === 1.0) return;

    if (this.speedNotificationTimer) {
      clearTimeout(this.speedNotificationTimer);
      this.speedNotificationTimer = null;
    }

    if (this.lastSpeedNotification === safeSpeed) return;

    this.speedNotificationTimer = setTimeout(() => {
      this.notifier.notify({
        title: 'Playback Speed',
        body: `${safeSpeed}x`,
        priority: 'low',
      });
      this.lastSpeedNotification = safeSpeed;
      this.speedNotificationTimer = null;
    }, 300);
  }

  async adjustVolume(delta) {
    const win = this.ctx.getMainWindow();
    if (!win) return null;

    const script = `
      (function() {
        const video = document.querySelector('video');
        if (!video) return null;
        video.volume = Math.max(0, Math.min(1, video.volume + ${delta}));
        return { 
          volume: Math.round(video.volume * 100), 
          muted: video.muted 
        };
      })();
    `;

    try {
      const result = await win.webContents.executeJavaScript(script, true);
      if (result) {
        const NotificationService = require('../utils/notifications');
        const notifier = new NotificationService(this.ctx);
        notifier.notify({
          title: 'Volume',
          body: `${result.volume}%`,
          priority: 'low',
        });
      }
      return result;
    } catch (error) {
      this.ctx.logger.error('Volume adjustment error:', error);
      return null;
    }
  }

  // MPRIS exposes a volume slider that gets dragged continuously, so unlike
  // adjustVolume() this sets an absolute level and stays quiet — a toast per
  // slider pixel would be unusable.
  async setVolume(level) {
    const win = this.ctx.getMainWindow();
    if (!win) return null;

    const safeLevel = Math.max(0, Math.min(1, Number(level) || 0));

    const script = `
      (function() {
        const video = document.querySelector('video');
        if (!video) return null;
        video.volume = ${safeLevel};
        if (${safeLevel} > 0 && video.muted) video.muted = false;
        return { volume: video.volume, muted: video.muted };
      })();
    `;

    try {
      return await win.webContents.executeJavaScript(script, true);
    } catch (error) {
      this.ctx.logger.error('setVolume error:', error);
      return null;
    }
  }

  async nextEpisode() {
    const win = this.ctx.getMainWindow();
    if (!win) return null;

    const script = `
      (function() {
        const button = document.querySelector(${JSON.stringify(PLAYER_SELECTORS.nextEpisode)});
        if (!button) return { status: 'unavailable' };
        button.click();
        return { status: 'clicked' };
      })();
    `;

    try {
      const result = await win.webContents.executeJavaScript(script, true);
      if (result?.status === 'clicked') {
        this.ctx.logger.debug('Advanced to next episode');
        return result;
      }

      // The next-episode button is only in the DOM while the player controls
      // are on screen. Netflix also binds Shift+N to the same action, and
      // sendInputEvent produces a trusted key event, so it works even with
      // the controls hidden.
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'N', modifiers: ['shift'] });
      win.webContents.sendInputEvent({ type: 'char', keyCode: 'N', modifiers: ['shift'] });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'N', modifiers: ['shift'] });
      this.ctx.logger.debug('Requested next episode via Shift+N');
      return { status: 'keyboard' };
    } catch (error) {
      this.ctx.logger.error('nextEpisode error:', error);
      return null;
    }
  }

  persistSessionState(playerData) {
    if (!this.ctx.store.get('sessionRestoreEnabled', true)) return;
    if (!playerData || !Number.isFinite(playerData.position)) return;
    if (!playerData.title || playerData.title === 'Netflix') return;

    const safeDuration = Number.isFinite(playerData.duration) ? playerData.duration : 0;
    const safePosition = Math.max(0, Number(playerData.position) || 0);
    const payload = {
      title: playerData.title,
      season: Number.isInteger(playerData.season) ? playerData.season : null,
      episode: Number.isInteger(playerData.episode) ? playerData.episode : null,
      episodeTitle: playerData.episodeTitle || null,
      duration: safeDuration,
      position: safePosition,
      playbackRate: Number(playerData.playbackRate) || this.ctx.store.get('playbackSpeed', 1.0),
      url: playerData.url || null,
      updatedAt: Date.now(),
    };

    if (safeDuration > 0 && safePosition / safeDuration > 0.98) {
      return;
    }

    this.ctx.store.set('lastSessionState', payload);
  }

  getRestorableSession(maxAgeHours = 12) {
    const last = this.ctx.store.get('lastSessionState', null);
    if (!last || !last.updatedAt) return null;
    const ageMs = Date.now() - Number(last.updatedAt);
    if (ageMs > maxAgeHours * 3600 * 1000) return null;
    if (!Number.isFinite(last.position) || last.position < 10) return null;
    return last;
  }

  async restorePreviousSession() {
    if (this.restoreInFlight || !this.ctx.store.get('sessionRestoreEnabled', true)) return false;

    const session = this.getRestorableSession();
    if (!session) return false;

    const win = this.ctx.getMainWindow();
    if (!win || win.isDestroyed()) return false;

    this.restoreInFlight = true;
    try {
      const currentUrl = win.webContents.getURL() || '';
      if (session.url && session.url.includes('netflix.com') && currentUrl !== session.url) {
        await win.loadURL(session.url);
      }

      let restored = false;
      for (let i = 0; i < 24; i++) {
        const script = `
          (function() {
            const video = document.querySelector('video');
            if (!video) return { restored: false, reason: 'no-video' };
            const desired = ${Number(session.position)};
            const duration = Number(video.duration) || 0;
            const safeTarget = duration > 0 ? Math.min(desired, Math.max(duration - 2, 0)) : desired;
            video.currentTime = safeTarget;
            video.playbackRate = ${Math.max(0.25, Math.min(4, Number(session.playbackRate) || 1))};
            return { restored: true, at: video.currentTime, duration };
          })();
        `;
        const result = await win.webContents.executeJavaScript(script, true);
        if (result?.restored) {
          restored = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }

      if (restored) {
        this.ctx.logger.info(
          `Session restored: ${session.title} @ ${Math.round(Number(session.position))}s`
        );
      }
      return restored;
    } catch (error) {
      this.ctx.logger.error('restorePreviousSession error:', error);
      return false;
    } finally {
      this.restoreInFlight = false;
    }
  }

  async toggleMute() {
    const win = this.ctx.getMainWindow();
    if (!win) return null;

    const script = `
      (function() {
        const video = document.querySelector('video');
        if (!video) return null;
        video.muted = !video.muted;
        return { muted: video.muted, volume: Math.round(video.volume * 100) };
      })();
    `;

    try {
      const result = await win.webContents.executeJavaScript(script, true);
      if (result) {
        const NotificationService = require('../utils/notifications');
        const notifier = new NotificationService(this.ctx);
        notifier.notify({
          title: result.muted ? 'Muted' : 'Unmuted',
          body: `Volume: ${result.volume}%`,
          priority: 'low',
        });
      }
      return result;
    } catch (error) {
      this.ctx.logger.error('Toggle mute error:', error);
      return null;
    }
  }

  async togglePlayPause() {
    const win = this.ctx.getMainWindow();
    if (!win) return null;

    const script = `
      (function() {
        const video = document.querySelector('video');
        if (!video) return null;
        if (video.paused) {
          video.play();
          return { action: 'play' };
        } else {
          video.pause();
          return { action: 'pause' };
        }
      })();
    `;

    try {
      const result = await win.webContents.executeJavaScript(script, true);
      if (result) {
        this.ctx.logger.debug(`Video ${result.action}`);
      }
      return result;
    } catch (error) {
      this.ctx.logger.error('Play/pause error:', error);
      return null;
    }
  }

  // resumable: false = stay paused, even after unlocking or refocusing (sleep timer etc)
  async pauseIfPlaying(reason = 'auto', { resumable = true } = {}) {
    if (!resumable) this.autoPaused = false;

    const win = this.ctx.getMainWindow();
    if (!win) return null;

    const script = `
      (function() {
        const video = document.querySelector('video');
        if (!video) return { status: 'no-video' };
        if (video.paused || video.ended) return { status: 'already-paused' };
        video.pause();
        return { status: 'paused' };
      })();
    `;

    try {
      const result = await win.webContents.executeJavaScript(script, true);
      if (result?.status === 'paused') {
        this.autoPaused = resumable;
        this.ctx.logger.debug(`Auto-paused playback (${reason})`);
      }
      return result;
    } catch (error) {
      this.ctx.logger.error('pauseIfPlaying error:', error);
      return null;
    }
  }

  async resumeIfAutoPaused(reason = 'auto') {
    if (!this.autoPaused) return null;

    const win = this.ctx.getMainWindow();
    if (!win) return null;

    const script = `
      (function() {
        const video = document.querySelector('video');
        if (!video) return { status: 'no-video' };
        if (video.ended) return { status: 'ended' };
        if (!video.paused) return { status: 'already-playing' };
        video.play();
        return { status: 'playing' };
      })();
    `;

    try {
      const result = await win.webContents.executeJavaScript(script, true);
      if (result?.status === 'playing' || result?.status === 'already-playing') {
        this.autoPaused = false;
        this.ctx.logger.debug(`Auto-resumed playback (${reason})`);
      }
      return result;
    } catch (error) {
      this.ctx.logger.error('resumeIfAutoPaused error:', error);
      return null;
    }
  }

  async seek(seconds) {
    const win = this.ctx.getMainWindow();
    if (!win) return null;

    const script = `
      (function() {
        const video = document.querySelector('video');
        if (!video) return null;
        const target = Math.max(0, Math.min(video.duration || Infinity, video.currentTime + ${seconds}));
        video.currentTime = target;
        return { currentTime: video.currentTime, duration: video.duration };
      })();
    `;

    try {
      const result = await win.webContents.executeJavaScript(script, true);
      if (result) {
        const NotificationService = require('../utils/notifications');
        const notifier = new NotificationService(this.ctx);
        notifier.notify({
          title: seconds >= 0 ? 'Forward' : 'Backward',
          body: `${seconds >= 0 ? '+' : ''}${seconds}s`,
          priority: 'low',
        });
      }
      return result;
    } catch (error) {
      this.ctx.logger.error('Seek error:', error);
      return null;
    }
  }

  async togglePictureInPicture() {
    const win = this.ctx.getMainWindow();
    if (!win) return null;

    const script = `
      (function() {
        const video = document.querySelector('video');
        if (!video) return { error: 'No video found' };
        
        if (document.pictureInPictureElement) {
          document.exitPictureInPicture();
          return { pip: false };
        } else if (document.pictureInPictureEnabled) {
          video.requestPictureInPicture().catch(e => {
            return { error: e.message };
          });
          return { pip: true };
        }
        return { error: 'PiP not supported' };
      })();
    `;

    try {
      const result = await win.webContents.executeJavaScript(script, true);

      if (result.error) {
        const NotificationService = require('../utils/notifications');
        const notifier = new NotificationService(this.ctx);
        notifier.notify({
          title: 'Picture-in-Picture',
          body: result.error,
          priority: 'high',
        });
        return null;
      }

      if (result.pip !== undefined) {
        const NotificationService = require('../utils/notifications');
        const notifier = new NotificationService(this.ctx);
        notifier.notify({
          title: result.pip ? 'PiP Enabled' : 'PiP Disabled',
          body: result.pip ? 'Picture-in-Picture mode active' : 'Exited PiP mode',
          priority: 'high',
        });
      }

      return result;
    } catch (error) {
      this.ctx.logger.error('PiP error:', error);
      return null;
    }
  }

  async reset() {
    await this.setSpeed(1.0);
    await this.adjustVolume(-999);
    await this.adjustVolume(1.0);

    const NotificationService = require('../utils/notifications');
    const notifier = new NotificationService(this.ctx);
    notifier.notify({
      title: 'Playback Reset',
      body: 'Speed and volume reset to defaults',
      priority: 'high',
    });

    this.ctx.logger.info('Playback settings reset');
  }

  async getState() {
    const win = this.ctx.getMainWindow();
    if (!win) return null;

    const script = `
      (function() {
        const video = document.querySelector('video');
        if (!video) return null;
        
        return {
          playing: !video.paused && !video.ended,
          currentTime: video.currentTime,
          duration: video.duration,
          volume: video.volume,
          muted: video.muted,
          playbackRate: video.playbackRate,
          buffered: video.buffered.length > 0 ? video.buffered.end(video.buffered.length - 1) : 0
        };
      })();
    `;

    try {
      return await win.webContents.executeJavaScript(script, true);
    } catch (error) {
      this.ctx.logger.error('getState error:', error);
      return null;
    }
  }

  async getNetworkMetrics() {
    const win = this.ctx.getMainWindow();
    if (!win) return null;

    const script = `
      (function() {
        const video = document.querySelector('video');
        const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
        const quality = video?.getVideoPlaybackQuality ? video.getVideoPlaybackQuality() : null;
        return {
          effectiveType: conn?.effectiveType || null,
          downlink: conn?.downlink || null,
          rtt: conn?.rtt || null,
          saveData: conn?.saveData || false,
          decodedFrames: quality?.totalVideoFrames || null,
          droppedFrames: quality?.droppedVideoFrames || null,
          webkitDecodedByteCount: video?.webkitVideoDecodedByteCount || null,
          readyState: video?.readyState ?? null,
          networkState: video?.networkState ?? null,
        };
      })();
    `;

    try {
      return await win.webContents.executeJavaScript(script, true);
    } catch (error) {
      this.ctx.logger.error('getNetworkMetrics error:', error);
      return null;
    }
  }
}

module.exports = PlaybackService;
