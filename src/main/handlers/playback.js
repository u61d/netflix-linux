const { ipcMain } = require('electron');
const { registerOn, registerHandle } = require('../utils/ipcTrace');

module.exports = function setupPlaybackHandlers(ctx) {
  registerOn(ctx, ipcMain, 'playback:auto-pause', async (_event, reason) => {
    try {
      if (!ctx.store.get('autoPauseOnBlur', false)) return;

      const playbackService = ctx.getService('playback');
      if (playbackService) {
        playbackService.pauseIfPlaying(reason || 'renderer');
      }
    } catch (error) {
      ctx.logger.error('playback:auto-pause error:', error);
    }
  });

  registerOn(ctx, ipcMain, 'playback:auto-resume', async (_event, reason) => {
    try {
      if (!ctx.store.get('autoPauseOnBlur', false)) return;

      const playbackService = ctx.getService('playback');
      if (playbackService) {
        playbackService.resumeIfAutoPaused(reason || 'renderer');
      }
    } catch (error) {
      ctx.logger.error('playback:auto-resume error:', error);
    }
  });

  const sleepTimer = () => ctx.getService('sleepTimer');

  registerHandle(ctx, ipcMain, 'sleep-timer:start', async (_event, minutes) => {
    const timer = sleepTimer();
    if (!timer) throw new Error('Sleep timer unavailable');
    return timer.startTimer(minutes);
  });

  registerHandle(ctx, ipcMain, 'sleep-timer:after-episode', async () => {
    const timer = sleepTimer();
    if (!timer) throw new Error('Sleep timer unavailable');
    return timer.armStopAfterEpisode();
  });

  registerHandle(ctx, ipcMain, 'sleep-timer:cancel', async () => {
    const timer = sleepTimer();
    if (!timer) throw new Error('Sleep timer unavailable');
    return timer.cancel();
  });

  registerHandle(ctx, ipcMain, 'sleep-timer:status', async () => {
    return sleepTimer()?.status() || null;
  });

  ctx.logger.debug('Playback handlers registered');
};
