const fs = require('fs');
const path = require('path');
const { app, dialog } = require('electron');
const { isDifferentVideo, isGenericTitle, isWatchUrl } = require('../../shared/mediaMetadata');

class WatchHistoryService {
  constructor(ctx) {
    this.ctx = ctx;
    this.currentSession = null;
    this.currentVideo = null;
    this.lastUpdateAt = null;
    this.sessionStartTime = null;
    this.lastValidTitle = null;
    this.currentSessionIndex = null;
    this.lastPersistAt = 0;
    this.pauseStartedAt = null;
    this.accumulatedPauseMs = 0;
    this.pauseFinalizeGraceMs = 45000;
  }

  trackSession(playerData) {
    if (!playerData) return;

    const now = Date.now();

    // just browsing, don't count trailers or the time spent here
    if (playerData.url && !isWatchUrl(playerData.url)) {
      if (this.currentSession && !this.pauseStartedAt) this.pauseStartedAt = this.lastUpdateAt;
      return;
    }

    const titleKnown = !isGenericTitle(playerData.title);
    if (titleKnown) this.lastValidTitle = playerData.title;
    if (!this.lastValidTitle) return;

    const isPlaying = playerData.playing;

    if (this.currentSession && isDifferentVideo(this.currentVideo, playerData)) {
      this.finalizeCurrentSession(this.lastUpdateAt);
      this.resetSessionState();
    }
    this.lastUpdateAt = now;

    if (isPlaying && !this.currentSession) {
      // might be the previous title if the controls are hidden, fillInDetails fixes it later
      this.currentSession = {
        title: this.lastValidTitle,
        season: playerData.season,
        episode: playerData.episode,
        episodeTitle: playerData.episodeTitle,
        startTime: now,
        startTimestamp: new Date(now).toISOString(),
      };
      this.currentVideo = { url: playerData.url };
      this.sessionStartTime = now;
      this.currentSessionIndex = null;
      this.lastPersistAt = 0;
      this.pauseStartedAt = null;
      this.accumulatedPauseMs = 0;
      this.ctx.logger.debug(`Started watching: ${this.currentSession.title}`);
    }

    if (!this.currentSession) return;
    this.fillInDetails(playerData, titleKnown);

    if (isPlaying) {
      if (this.pauseStartedAt) {
        this.accumulatedPauseMs += now - this.pauseStartedAt;
        this.pauseStartedAt = null;
      }

      const elapsedSeconds = Math.floor(this.getActiveElapsedMs(now) / 1000);
      if (elapsedSeconds >= 60 && now - this.lastPersistAt >= 15000) {
        const persisted = this.persistCurrentSession(now, false);
        if (persisted) {
          this.lastPersistAt = now;
        }
      }
      return;
    }

    if (!this.pauseStartedAt) {
      this.pauseStartedAt = now;
      return;
    }

    if (now - this.pauseStartedAt >= this.pauseFinalizeGraceMs) {
      this.finalizeCurrentSession(now);
      this.resetSessionState();
    }
  }

  // title and episode often show up a bit late
  fillInDetails(playerData, titleKnown) {
    const session = this.currentSession;
    const video = this.currentVideo;

    if (titleKnown) {
      session.title = playerData.title;
      video.title = playerData.title;
    }
    video.url = playerData.url ?? video.url;
    session.season = video.season = playerData.season ?? session.season;
    session.episode = video.episode = playerData.episode ?? session.episode;
    session.episodeTitle = playerData.episodeTitle || session.episodeTitle;
  }

  persistCurrentSession(now, isFinal) {
    if (
      !this.currentSession ||
      this.sessionStartTime === null ||
      this.sessionStartTime === undefined
    ) {
      return false;
    }

    const durationSeconds = Math.floor(this.getActiveElapsedMs(now) / 1000);
    const duration = Math.floor(durationSeconds / 60);

    if (duration < 1 && isFinal && this.currentSessionIndex === null) {
      return false;
    }

    if (duration < 1 && !isFinal) {
      return false;
    }

    const history = this.ctx.store.get('watchHistory', []);

    const sessionData = {
      ...this.currentSession,
      endTime: now,
      endTimestamp: new Date(now).toISOString(),
      duration,
      durationSeconds,
      inProgress: !isFinal,
    };

    if (this.currentSessionIndex === null) {
      history.unshift(sessionData);
      this.currentSessionIndex = 0;
      this.ctx.store.set('watchHistory', history.slice(0, 500));
      this.ctx.logger.debug(`History entries: ${history.length}`);
      this.emitHistoryUpdated();
      return true;
    }

    if (history[this.currentSessionIndex]) {
      history[this.currentSessionIndex] = { ...history[this.currentSessionIndex], ...sessionData };
      this.ctx.store.set('watchHistory', history.slice(0, 500));
      this.ctx.logger.debug(`History entries: ${history.length}`);
      this.emitHistoryUpdated();
      return true;
    }

    return false;
  }

  getActiveElapsedMs(now) {
    if (
      !this.currentSession ||
      this.sessionStartTime === null ||
      this.sessionStartTime === undefined
    ) {
      return 0;
    }
    const livePausedMs = this.pauseStartedAt ? now - this.pauseStartedAt : 0;
    const activeMs = now - this.sessionStartTime - this.accumulatedPauseMs - livePausedMs;
    return Math.max(0, activeMs);
  }

  finalizeCurrentSession(now) {
    const duration = Math.floor(this.getActiveElapsedMs(now) / 1000 / 60);
    const finalized = this.persistCurrentSession(now, true);
    if (finalized) {
      this.ctx.logger.info(`✓ Saved session: ${this.currentSession.title} (${duration}m)`);
    }
  }

  resetSessionState() {
    this.currentSession = null;
    this.currentVideo = null;
    this.sessionStartTime = null;
    this.currentSessionIndex = null;
    this.lastPersistAt = 0;
    this.pauseStartedAt = null;
    this.accumulatedPauseMs = 0;
  }

  emitHistoryUpdated() {
    try {
      const { BrowserWindow } = require('electron');
      const windows = BrowserWindow.getAllWindows();
      for (const win of windows) {
        if (win.isDestroyed()) continue;
        const url = win.webContents.getURL() || '';
        if (!url.includes('history/index.html')) continue;
        win.webContents.send('history:updated');
      }
    } catch (error) {
      this.ctx.logger.debug('History update notify failed:', error.message);
    }
  }

  showQuickStats() {
    const NotificationService = require('../utils/notifications');
    const notifier = new NotificationService(this.ctx);

    const win = this.ctx.getMainWindow();
    const title = win ? win.getTitle() : 'Netflix';

    const history = this.ctx.store.get('watchHistory', []);
    const totalMinutes = history.reduce((sum, s) => sum + (s.duration || 0), 0);
    const totalHours = Math.floor(totalMinutes / 60);

    const speed = this.ctx.store.get('playbackSpeed', 1.0);
    const autoSkip = this.ctx.store.get('autoSkipIntro', true);
    const rpcManager = this.ctx.getManager('rpc');
    const rpcConnected = rpcManager?.ready || false;

    const body = `Now Playing: ${title}

Total Watch Time: ${totalHours}h ${totalMinutes % 60}m
Sessions: ${history.length}

Playback Speed: ${speed}x
Auto-Skip: ${autoSkip ? 'ON' : 'OFF'}
Discord: ${rpcConnected ? 'Connected' : 'Disconnected'}`;

    notifier.notify({
      title: 'Netflix Stats',
      body,
      silent: false,
      priority: 'high',
    });

    this.ctx.logger.info('✓ Stats displayed');
  }

  async export() {
    const win = this.ctx.getMainWindow();
    if (!win) return;

    const history = this.ctx.store.get('watchHistory', []);

    if (history.length === 0) {
      const NotificationService = require('../utils/notifications');
      const notifier = new NotificationService(this.ctx);
      notifier.notify({
        title: 'Export History',
        body: 'No history to export',
        priority: 'high',
      });
      return;
    }

    const { filePath, canceled } = await dialog.showSaveDialog(win, {
      title: 'Export Watch History',
      defaultPath: path.join(app.getPath('documents'), 'netflix-history.json'),
      filters: [
        { name: 'JSON', extensions: ['json'] },
        { name: 'CSV', extensions: ['csv'] },
        { name: 'Text', extensions: ['txt'] },
      ],
    });

    if (canceled || !filePath) return;

    const ext = path.extname(filePath).toLowerCase();
    let content;

    if (ext === '.json') {
      content = JSON.stringify(
        {
          exported: new Date().toISOString(),
          totalSessions: history.length,
          totalMinutes: history.reduce((sum, s) => sum + (s.duration || 0), 0),
          sessions: history,
        },
        null,
        2
      );
    } else if (ext === '.csv') {
      const headers = 'Title,Season,Episode,Episode Title,Start Time,End Time,Duration (min)\n';
      const rows = history
        .map((s) => {
          const cols = [
            `"${s.title || ''}"`,
            s.season || '',
            s.episode || '',
            `"${s.episodeTitle || ''}"`,
            s.startTimestamp || '',
            s.endTimestamp || '',
            s.duration || 0,
          ];
          return cols.join(',');
        })
        .join('\n');
      content = headers + rows;
    } else {
      const totalMinutes = history.reduce((sum, s) => sum + (s.duration || 0), 0);
      content = `Netflix Watch History
Exported: ${new Date().toISOString()}
Total Sessions: ${history.length}
Total Time: ${Math.floor(totalMinutes / 60)}h ${totalMinutes % 60}m

${history
  .map((s, i) => {
    let line = `${i + 1}. ${s.title}`;
    if (s.season && s.episode) {
      line += ` S${s.season}E${s.episode}`;
    }
    if (s.episodeTitle) {
      line += ` - ${s.episodeTitle}`;
    }
    line += ` (${s.duration}m)`;
    line += `\n   ${s.startTimestamp}`;
    return line;
  })
  .join('\n\n')}`;
    }

    fs.writeFileSync(filePath, content, 'utf8');

    const NotificationService = require('../utils/notifications');
    const notifier = new NotificationService(this.ctx);
    notifier.notify({
      title: 'History Exported',
      body: `Saved to ${path.basename(filePath)}`,
      priority: 'high',
    });

    this.ctx.logger.info('✓ History exported to:', filePath);

    const { shell } = require('electron');
    setTimeout(() => {
      shell.showItemInFolder(filePath);
    }, 1000);
  }

  // leftovers from crashes, and from older versions that never closed them
  closeStaleSessions() {
    const history = this.ctx.store.get('watchHistory', []);
    const stale = history.filter((entry) => entry?.inProgress).length;
    if (!stale) return;

    this.ctx.store.set(
      'watchHistory',
      history.map((entry) => (entry?.inProgress ? { ...entry, inProgress: false } : entry))
    );
    this.ctx.logger.info(`Closed ${stale} unfinished history session(s)`);
  }

  // use the last update, not now, or time spent idle gets counted
  cleanup() {
    if (this.currentSession) {
      this.finalizeCurrentSession(this.lastUpdateAt);
      this.resetSessionState();
    }
  }
}

module.exports = WatchHistoryService;
