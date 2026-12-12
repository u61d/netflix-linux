const mockBlockers = new Set();
let mockNextId = 1;
jest.mock('electron', () => ({
  powerSaveBlocker: {
    start: jest.fn(() => {
      mockBlockers.add(mockNextId);
      return mockNextId++;
    }),
    stop: jest.fn((id) => mockBlockers.delete(id)),
    isStarted: jest.fn((id) => mockBlockers.has(id)),
  },
}));

const { powerSaveBlocker } = require('electron');
const ScreenWakeLock = require('../../../src/main/services/ScreenWakeLock');

const playing = (extra = {}) => ({
  url: 'https://www.netflix.com/watch/81234567',
  playing: true,
  ...extra,
});

describe('ScreenWakeLock', () => {
  let ctx;
  let lock;
  let stored;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    mockBlockers.clear();
    stored = {};
    ctx = {
      store: { get: jest.fn((key, fallback) => (key in stored ? stored[key] : fallback)) },
      logger: { warn: jest.fn() },
    };
    lock = new ScreenWakeLock(ctx);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('holds one blocker while a watch page plays', () => {
    lock.onPlayerUpdate(playing());
    lock.onPlayerUpdate(playing());

    expect(powerSaveBlocker.start).toHaveBeenCalledTimes(1);
    expect(powerSaveBlocker.start).toHaveBeenCalledWith('prevent-display-sleep');
    expect(lock.isHeld()).toBe(true);
  });

  it('releases on pause', () => {
    lock.onPlayerUpdate(playing());
    lock.onPlayerUpdate(playing({ playing: false }));
    expect(lock.isHeld()).toBe(false);
  });

  it('ignores billboard trailers on the browse page', () => {
    lock.onPlayerUpdate(playing({ url: 'https://www.netflix.com/browse' }));
    expect(powerSaveBlocker.start).not.toHaveBeenCalled();
  });

  it('releases once updates stop coming', () => {
    lock.onPlayerUpdate(playing());
    jest.advanceTimersByTime(ScreenWakeLock.STALE_MS - 1);
    expect(lock.isHeld()).toBe(true);
    jest.advanceTimersByTime(1);
    expect(lock.isHeld()).toBe(false);
  });

  it('respects the setting, including being switched off mid-episode', () => {
    lock.onPlayerUpdate(playing());
    stored.keepScreenAwake = false;
    lock.applySetting();
    expect(lock.isHeld()).toBe(false);

    lock.onPlayerUpdate(playing());
    expect(powerSaveBlocker.start).toHaveBeenCalledTimes(1);
  });

  it('carries on if the blocker cannot be started', () => {
    powerSaveBlocker.start.mockImplementationOnce(() => {
      throw new Error('no session bus');
    });
    expect(() => lock.onPlayerUpdate(playing())).not.toThrow();
    expect(ctx.logger.warn).toHaveBeenCalled();
  });
});
