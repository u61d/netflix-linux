const WatchHistoryService = require('../../../src/main/services/WatchHistoryService');

jest.mock('electron', () => ({
  ipcMain: {
    handle: jest.fn(),
    on: jest.fn(),
  },
}));

const setupHistoryHandlers = require('../../../src/main/handlers/history');

function createCtx() {
  const storeData = { watchHistory: [] };

  const store = {
    get: jest.fn((key, fallback) => (key in storeData ? storeData[key] : fallback)),
    set: jest.fn((key, value) => {
      storeData[key] = value;
    }),
  };

  const playbackService = { autoApplySpeed: jest.fn() };
  const rpcManager = { updateFromPlayer: jest.fn() };

  const ctx = {
    store,
    logger: {
      debug: jest.fn(),
      info: jest.fn(),
      error: jest.fn(),
    },
    getService: jest.fn((name) => {
      if (name === 'history') return ctx.historyService;
      if (name === 'playback') return playbackService;
      return null;
    }),
    getManager: jest.fn((name) => {
      if (name === 'rpc') return rpcManager;
      return null;
    }),
  };

  ctx.historyService = new WatchHistoryService(ctx);

  return { ctx, storeData, playbackService, rpcManager };
}

function getHandler(mockHandle, channel) {
  const call = mockHandle.mock.calls.find(([name]) => name === channel);
  return call ? call[1] : null;
}

describe('Watch history IPC and service integration', () => {
  let ctx;
  let storeData;
  let ipcMain;
  let dateNowSpy;

  beforeEach(() => {
    jest.clearAllMocks();
    ({ ctx, storeData } = createCtx());
    ipcMain = require('electron').ipcMain;

    setupHistoryHandlers(ctx);
  });

  afterEach(() => {
    if (dateNowSpy) dateNowSpy.mockRestore();
  });

  it('stores sessions on playback end and clears correctly', async () => {
    const times = [0, 62_000, 120_000, 130_000, 192_000, 260_000];
    dateNowSpy = jest.spyOn(Date, 'now').mockImplementation(() => times.shift() ?? 260_000);

    const playerUpdateCall = ipcMain.on.mock.calls.find(([name]) => name === 'player:update');
    expect(playerUpdateCall).toBeDefined();
    const playerUpdate = playerUpdateCall[1];

    
    playerUpdate(null, { title: 'Show A', playing: true });
    playerUpdate(null, { title: 'Show A', playing: false });
    playerUpdate(null, { title: 'Show A', playing: false });

    
    playerUpdate(null, { title: 'Show B', playing: true });
    playerUpdate(null, { title: 'Show B', playing: false });
    playerUpdate(null, { title: 'Show B', playing: false });

    expect(storeData.watchHistory).toHaveLength(2);
    expect(storeData.watchHistory[0].title).toBe('Show B');
    expect(storeData.watchHistory[1].title).toBe('Show A');

    const getHistory = getHandler(ipcMain.handle, 'get-watch-history');
    const clearHistory = getHandler(ipcMain.handle, 'clear-watch-history');

    const history = await getHistory();
    expect(history).toHaveLength(2);

    await clearHistory();
    expect(storeData.watchHistory).toEqual([]);
  });
});

describe('WatchHistoryService sessions', () => {
  let ctx;
  let storeData;
  let service;
  let now;

  const watch = (id) => `https://www.netflix.com/watch/${id}`;
  const update = (fields = {}) =>
    service.trackSession({
      title: 'Lupin',
      season: null,
      episode: 1,
      episodeTitle: 'Chapter 1',
      url: watch(1),
      playing: true,
      ...fields,
    });
  const play = (minutes, fields) => {
    for (let i = 0; i < minutes * 60; i += 1) {
      update(fields);
      now += 1000;
    }
  };
  const summary = () =>
    storeData.watchHistory.map((entry) => [entry.title, entry.episode, entry.duration]);

  beforeEach(() => {
    now = 1_800_000_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    ({ ctx, storeData } = createCtx());
    service = ctx.historyService;
  });

  afterEach(() => Date.now.mockRestore());

  it('keeps binged episodes apart', () => {
    play(10, { episode: 1, url: watch(1) });
    play(20, { episode: 2, episodeTitle: 'Chapter 2', url: watch(2) });
    service.cleanup();

    expect(summary()).toEqual([
      ['Lupin', 2, 19],
      ['Lupin', 1, 9],
    ]);
  });

  it('splits on the episode number even if the address stays the same', () => {
    play(10, { episode: 1 });
    play(10, { episode: 2 });

    expect(storeData.watchHistory.map((entry) => entry.episode)).toEqual([2, 1]);
  });

  it('fills in the episode once the controls show it', () => {
    play(10);
    play(5, { title: 'Netflix', episode: null, episodeTitle: null, url: watch(2) });
    play(5, { episode: 2, episodeTitle: 'Chapter 2', url: watch(2) });
    service.cleanup();

    expect(summary()).toEqual([
      ['Lupin', 2, 9],
      ['Lupin', 1, 9],
    ]);
    expect(storeData.watchHistory[0].episodeTitle).toBe('Chapter 2');
  });

  it('corrects the title when the next video turns out to be something else', () => {
    play(10);
    play(2, { title: 'Netflix', episode: null, episodeTitle: null, url: watch(9) });
    play(8, { title: 'Glass Onion', episode: null, episodeTitle: null, url: watch(9) });
    service.cleanup();

    expect(summary()).toEqual([
      ['Glass Onion', null, 9],
      ['Lupin', 1, 9],
    ]);
  });

  it('is one session when the title comes and goes', () => {
    play(5);
    play(5, { title: 'Netflix', episode: null, episodeTitle: null });
    play(5);

    expect(storeData.watchHistory).toHaveLength(1);
  });

  it('does not count time on the browse page', () => {
    const browse = { title: 'Netflix', episode: null, url: 'https://www.netflix.com/browse' };
    play(10);
    play(60, browse);
    play(10);
    play(60, browse);
    service.cleanup();

    expect(storeData.watchHistory.reduce((sum, entry) => sum + entry.duration, 0)).toBe(19);
    expect(storeData.watchHistory.every((entry) => !entry.inProgress)).toBe(true);
  });

  it('leaves the update it was given alone, since other services read it too', () => {
    play(1);
    const payload = { title: 'Netflix', url: watch(2), playing: true };
    service.trackSession(payload);

    expect(payload.title).toBe('Netflix');
  });

  it('closes the running session on quit, ending when playback last reported', () => {
    play(10);
    expect(storeData.watchHistory[0].inProgress).toBe(true);

    now += 3_600_000;
    service.cleanup();

    expect(storeData.watchHistory[0]).toMatchObject({ inProgress: false, duration: 9 });
  });

  it('closes sessions an earlier run left open', () => {
    storeData.watchHistory = [
      { title: 'A', duration: 5, inProgress: true },
      { title: 'B', duration: 6, inProgress: false },
      { title: 'C', duration: 7 },
    ];
    service.closeStaleSessions();

    expect(storeData.watchHistory).toEqual([
      { title: 'A', duration: 5, inProgress: false },
      { title: 'B', duration: 6, inProgress: false },
      { title: 'C', duration: 7 },
    ]);

    ctx.store.set.mockClear();
    service.closeStaleSessions();
    expect(ctx.store.set).not.toHaveBeenCalled();
  });
});
