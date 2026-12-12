const mockNotify = jest.fn();
jest.mock('../../../src/main/utils/notifications', () =>
  jest.fn().mockImplementation(() => ({ notify: mockNotify }))
);

const SleepTimer = require('../../../src/main/services/SleepTimer');

const MINUTE = 60 * 1000;
const watch = (id, extra = {}) => ({
  url: `https://www.netflix.com/watch/${id}?trackId=1`,
  playing: true,
  position: 100,
  duration: 3000,
  ...extra,
});
const flush = () => new Promise((resolve) => jest.requireActual('timers').setImmediate(resolve));

describe('SleepTimer', () => {
  let ctx;
  let timer;
  let playback;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(new Date(2026, 11, 12, 22, 0));
    playback = { pauseIfPlaying: jest.fn().mockResolvedValue({ status: 'paused' }) };
    ctx = {
      logger: { info: jest.fn(), error: jest.fn() },
      getService: jest.fn((name) => (name === 'playback' ? playback : null)),
      getManager: jest.fn(() => ({ update: jest.fn() })),
    };
    timer = new SleepTimer(ctx);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('pauses when the time is up, and not as a resumable pause', async () => {
    timer.start('min30');
    expect(timer.label()).toBe('Pauses at 22:30');

    jest.advanceTimersByTime(30 * MINUTE - 1);
    expect(playback.pauseIfPlaying).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    await flush();

    expect(playback.pauseIfPlaying).toHaveBeenCalledWith('sleep-timer', { resumable: false });
    expect(timer.isActive()).toBe(false);
  });

  it('warns a minute before', () => {
    timer.start('min15');
    jest.advanceTimersByTime(14 * MINUTE);
    expect(mockNotify).toHaveBeenLastCalledWith(
      expect.objectContaining({ body: 'Pausing in 1 minute' })
    );
  });

  it('cancel stops it firing', async () => {
    timer.start('min15');
    timer.cancel();
    jest.advanceTimersByTime(60 * MINUTE);
    await flush();
    expect(playback.pauseIfPlaying).not.toHaveBeenCalled();
  });

  it('end of episode fires when Netflix rolls into the next one', async () => {
    timer.onPlayerUpdate(watch(1));
    timer.start('ep1');
    timer.onPlayerUpdate(watch(1, { position: 2500 }));
    expect(playback.pauseIfPlaying).not.toHaveBeenCalled();

    timer.onPlayerUpdate(watch(2, { position: 0 }));
    await flush();
    expect(playback.pauseIfPlaying).toHaveBeenCalledTimes(1);
  });

  it('end of episode fires when a title just ends, but not on a pause midway', async () => {
    timer.onPlayerUpdate(watch(7));
    timer.start('ep1');

    timer.onPlayerUpdate(watch(7, { playing: false, position: 1200 }));
    expect(timer.isActive()).toBe(true);

    timer.onPlayerUpdate(watch(7, { playing: false, position: 2999.5 }));
    await flush();
    expect(playback.pauseIfPlaying).toHaveBeenCalledTimes(1);
  });

  // ending and then rolling over is still one episode
  it('counts an episode once', async () => {
    timer.onPlayerUpdate(watch(1));
    timer.start('ep2');

    timer.onPlayerUpdate(watch(1, { playing: false, position: 3000 }));
    timer.onPlayerUpdate(watch(2, { position: 0 }));
    expect(timer.label()).toBe('Pauses after this episode');

    timer.onPlayerUpdate(watch(3, { position: 0 }));
    await flush();
    expect(playback.pauseIfPlaying).toHaveBeenCalledTimes(1);
  });

  it('cycle walks the presets and then turns off', () => {
    for (const preset of SleepTimer.PRESETS) {
      timer.cycle();
      expect(timer.preset).toBe(preset);
    }
    timer.cycle();
    expect(timer.isActive()).toBe(false);
  });

  it('menuItem ticks the running preset', () => {
    timer.start('ep1');
    const item = timer.menuItem();
    expect(item.label).toBe('Sleep Timer (Pauses after this episode)');
    expect(item.submenu.find((i) => i.label === '✓ End of this episode')).toBeDefined();
    expect(item.submenu.find((i) => i.label === 'Turn Off').enabled).toBe(true);
  });

  it('logs instead of throwing when pausing fails', async () => {
    playback.pauseIfPlaying.mockRejectedValue(new Error('page gone'));
    timer.start('min15');
    jest.advanceTimersByTime(15 * MINUTE);
    await flush();
    expect(ctx.logger.error).toHaveBeenCalled();
  });
});
