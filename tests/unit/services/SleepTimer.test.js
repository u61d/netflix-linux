const SleepTimer = require('../../../src/main/services/SleepTimer');

const mockNotify = jest.fn();
jest.mock('../../../src/main/utils/notifications', () =>
  jest.fn().mockImplementation(() => ({ notify: mockNotify }))
);

describe('SleepTimer', () => {
  let ctx;
  let timer;
  let playback;

  const playing = (overrides = {}) => ({
    title: 'Lupin',
    season: null,
    episode: 3,
    url: 'https://www.netflix.com/watch/1',
    position: 100,
    duration: 3000,
    playing: true,
    ...overrides,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();

    playback = { pauseIfPlaying: jest.fn().mockResolvedValue({ status: 'paused' }) };
    ctx = {
      store: { get: jest.fn((_key, fallback) => fallback) },
      logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
      getService: jest.fn((name) => (name === 'playback' ? playback : null)),
    };

    timer = new SleepTimer(ctx);
  });

  afterEach(() => {
    timer.cleanup();
    jest.useRealTimers();
  });

  describe('timer mode', () => {
    it('pauses once the time is up', () => {
      timer.startTimer(30);
      expect(playback.pauseIfPlaying).not.toHaveBeenCalled();

      jest.advanceTimersByTime(30 * 60000);

      expect(playback.pauseIfPlaying).toHaveBeenCalledWith('sleep-timer', { resumable: false });
      expect(mockNotify).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Sleep timer', priority: 'high' })
      );
    });

    it('reports how long is left', () => {
      const status = timer.startTimer(45);

      expect(status).toMatchObject({ active: true, mode: 'timer', minutesLeft: 45 });

      jest.advanceTimersByTime(20 * 60000);
      expect(timer.status().minutesLeft).toBe(25);
    });

    it('clamps a silly duration', () => {
      expect(timer.startTimer(0).minutesLeft).toBe(1);
      expect(timer.startTimer(99999).minutesLeft).toBe(600);
      expect(timer.startTimer('nonsense').minutesLeft).toBe(1);
    });

    it('replaces an existing timer rather than stacking', () => {
      timer.startTimer(30);
      timer.startTimer(10);

      jest.advanceTimersByTime(10 * 60000);
      expect(playback.pauseIfPlaying).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(30 * 60000);
      expect(playback.pauseIfPlaying).toHaveBeenCalledTimes(1);
    });

    it('cancels', () => {
      timer.startTimer(30);
      expect(timer.cancel()).toEqual({
        active: false,
        mode: null,
        endsAt: null,
        minutesLeft: null,
      });

      jest.advanceTimersByTime(60 * 60000);
      expect(playback.pauseIfPlaying).not.toHaveBeenCalled();
    });

    it('clears itself once it has fired', () => {
      timer.startTimer(5);
      jest.advanceTimersByTime(5 * 60000);

      expect(timer.status().active).toBe(false);
    });
  });

  describe('stop after this episode', () => {
    it('does nothing until the episode is nearly over', () => {
      timer.armStopAfterEpisode();
      timer.onPlayerUpdate(playing({ position: 100 }));
      timer.onPlayerUpdate(playing({ position: 2000 }));

      expect(playback.pauseIfPlaying).not.toHaveBeenCalled();
    });

    it('pauses at the end of the episode', () => {
      timer.armStopAfterEpisode();
      timer.onPlayerUpdate(playing({ position: 100 }));
      timer.onPlayerUpdate(playing({ position: 2997 }));

      expect(playback.pauseIfPlaying).toHaveBeenCalledWith('sleep-timer', { resumable: false });
    });

    // the episode playing when it was armed is the one it waits for
    it('pauses if Netflix rolls into the next episode by itself', () => {
      timer.armStopAfterEpisode();
      timer.onPlayerUpdate(playing({ episode: 3 }));
      timer.onPlayerUpdate(playing({ episode: 4, position: 10 }));

      expect(playback.pauseIfPlaying).toHaveBeenCalledWith('sleep-timer', { resumable: false });
    });

    it('recognises the next episode by its address alone', () => {
      timer.armStopAfterEpisode();
      timer.onPlayerUpdate(playing());
      timer.onPlayerUpdate(
        playing({ url: 'https://www.netflix.com/watch/2', title: 'Netflix', episode: null })
      );

      expect(playback.pauseIfPlaying).toHaveBeenCalledTimes(1);
    });

    it('waits for the next episode to be playing, or the pause would not take', () => {
      timer.armStopAfterEpisode();
      timer.onPlayerUpdate(playing());
      timer.onPlayerUpdate(playing({ episode: 4, position: 0, playing: false }));
      expect(playback.pauseIfPlaying).not.toHaveBeenCalled();

      timer.onPlayerUpdate(playing({ episode: 4, position: 1 }));
      expect(playback.pauseIfPlaying).toHaveBeenCalledTimes(1);
    });

    // happens every time the controls hide
    it('is not fooled by the title disappearing and coming back', () => {
      timer.armStopAfterEpisode();
      timer.onPlayerUpdate(playing());
      timer.onPlayerUpdate(playing({ title: 'Netflix', episode: null, position: 104 }));
      timer.onPlayerUpdate(playing({ position: 200, season: 1 }));

      expect(playback.pauseIfPlaying).not.toHaveBeenCalled();
      expect(timer.status().active).toBe(true);
    });

    it('copes with being armed while the title is hidden', () => {
      timer.armStopAfterEpisode();
      timer.onPlayerUpdate(playing({ title: 'Netflix', episode: null }));
      timer.onPlayerUpdate(playing({ position: 200 }));
      expect(playback.pauseIfPlaying).not.toHaveBeenCalled();

      timer.onPlayerUpdate(playing({ episode: 4 }));
      expect(playback.pauseIfPlaying).toHaveBeenCalledTimes(1);
    });

    it('ignores trailers on the browse page', () => {
      timer.armStopAfterEpisode();
      timer.onPlayerUpdate(playing());
      timer.onPlayerUpdate(
        playing({ url: 'https://www.netflix.com/browse', title: 'Netflix', position: 58, duration: 60 })
      );

      expect(playback.pauseIfPlaying).not.toHaveBeenCalled();
    });

    it('disarms after firing', () => {
      timer.armStopAfterEpisode();
      timer.onPlayerUpdate(playing());
      timer.onPlayerUpdate(playing({ position: 2999 }));
      timer.onPlayerUpdate(playing({ position: 2999 }));

      expect(playback.pauseIfPlaying).toHaveBeenCalledTimes(1);
      expect(timer.status().active).toBe(false);
    });

    it('ignores updates when it is not armed', () => {
      timer.onPlayerUpdate(playing({ position: 2999 }));
      expect(playback.pauseIfPlaying).not.toHaveBeenCalled();
    });

    it('ignores an update with no usable position or duration', () => {
      timer.armStopAfterEpisode();
      timer.onPlayerUpdate(playing());
      timer.onPlayerUpdate(playing({ duration: 0 }));
      timer.onPlayerUpdate(playing({ position: NaN }));
      timer.onPlayerUpdate(null);

      expect(playback.pauseIfPlaying).not.toHaveBeenCalled();
    });

    it('replaces a running countdown', () => {
      timer.startTimer(30);
      expect(timer.armStopAfterEpisode()).toMatchObject({ mode: 'episode', endsAt: null });

      jest.advanceTimersByTime(60 * 60000);
      expect(playback.pauseIfPlaying).not.toHaveBeenCalled();
    });
  });

  it('survives playback being unavailable', () => {
    ctx.getService.mockReturnValue(null);
    timer.startTimer(1);

    expect(() => jest.advanceTimersByTime(60000)).not.toThrow();
  });
});
