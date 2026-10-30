const { powerMonitor } = require('electron');
const PowerService = require('../../../src/main/services/PowerService');

jest.mock('electron', () => {
  const handlers = new Map();
  return {
    powerMonitor: {
      on: jest.fn((event, handler) => {
        if (!handlers.has(event)) handlers.set(event, []);
        handlers.get(event).push(handler);
      }),
      removeListener: jest.fn((event, handler) => {
        const list = handlers.get(event) || [];
        const index = list.indexOf(handler);
        if (index >= 0) list.splice(index, 1);
      }),
      emit: (event) => (handlers.get(event) || []).slice().forEach((handler) => handler()),
      listenerCount: (event) => (handlers.get(event) || []).length,
      __reset: () => handlers.clear(),
    },
  };
});

describe('PowerService', () => {
  let ctx;
  let service;
  let playback;
  let stored;

  beforeEach(() => {
    jest.clearAllMocks();
    powerMonitor.__reset();

    stored = {};
    playback = {
      pauseIfPlaying: jest.fn().mockResolvedValue({ status: 'paused' }),
      resumeIfAutoPaused: jest.fn().mockResolvedValue({ status: 'playing' }),
    };

    ctx = {
      store: { get: jest.fn((key, fallback) => (key in stored ? stored[key] : fallback)) },
      logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
      getService: jest.fn((name) => (name === 'playback' ? playback : null)),
    };

    service = new PowerService(ctx);
  });

  describe('start', () => {
    it('listens for going away and coming back', () => {
      service.start();

      for (const event of ['suspend', 'lock-screen', 'resume', 'unlock-screen']) {
        expect(powerMonitor.listenerCount(event)).toBe(1);
      }
    });

    it('does not attach a second set of listeners', () => {
      service.start();
      service.start();

      expect(powerMonitor.listenerCount('suspend')).toBe(1);
    });
  });

  describe('pausing', () => {
    beforeEach(() => service.start());

    it.each(['suspend', 'lock-screen'])('pauses on %s', (event) => {
      powerMonitor.emit(event);
      expect(playback.pauseIfPlaying).toHaveBeenCalledWith(event);
    });

    it.each(['resume', 'unlock-screen'])('resumes on %s', (event) => {
      powerMonitor.emit(event);
      expect(playback.resumeIfAutoPaused).toHaveBeenCalledWith(event);
    });

    // resumeIfAutoPaused is itself a no-op unless this service paused it, so a
    // video the user paused by hand is not restarted by unlocking
    it('leaves resuming to PlaybackService to decide', () => {
      powerMonitor.emit('unlock-screen');
      expect(playback.resumeIfAutoPaused).toHaveBeenCalled();
      expect(playback.pauseIfPlaying).not.toHaveBeenCalled();
    });

    it('does nothing at all when the setting is off', () => {
      stored.pauseOnLock = false;

      powerMonitor.emit('lock-screen');
      powerMonitor.emit('unlock-screen');

      expect(playback.pauseIfPlaying).not.toHaveBeenCalled();
      expect(playback.resumeIfAutoPaused).not.toHaveBeenCalled();
    });

    it('is on unless it has been turned off', () => {
      powerMonitor.emit('lock-screen');
      expect(playback.pauseIfPlaying).toHaveBeenCalled();
    });

    it('survives playback being unavailable', () => {
      ctx.getService.mockReturnValue(null);
      expect(() => powerMonitor.emit('suspend')).not.toThrow();
    });
  });

  describe('stop', () => {
    it('detaches every listener', () => {
      service.start();
      service.stop();

      for (const event of ['suspend', 'lock-screen', 'resume', 'unlock-screen']) {
        expect(powerMonitor.listenerCount(event)).toBe(0);
      }
    });

    it('can be started again afterwards', () => {
      service.start();
      service.stop();
      service.start();

      expect(powerMonitor.listenerCount('suspend')).toBe(1);
    });

    it('cleanup stops it', () => {
      service.start();
      service.cleanup();
      expect(powerMonitor.listenerCount('suspend')).toBe(0);
    });

    it('does not throw if detaching fails', () => {
      service.start();
      powerMonitor.removeListener.mockImplementationOnce(() => {
        throw new Error('gone');
      });

      expect(() => service.stop()).not.toThrow();
      expect(service.listeners).toEqual([]);
    });
  });
});
