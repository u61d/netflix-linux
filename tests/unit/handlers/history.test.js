const { ipcMain } = require('electron');
const setupHistoryHandlers = require('../../../src/main/handlers/history');

jest.mock('electron', () => ({
  ipcMain: { handle: jest.fn(), on: jest.fn() },
}));

describe('History handlers: player:update', () => {
  let ctx;
  let services;
  let managers;

  beforeEach(() => {
    jest.clearAllMocks();

    services = {
      history: { trackSession: jest.fn(), export: jest.fn() },
      playback: { autoApplySpeed: jest.fn() },
      screenWake: { onPlayerUpdate: jest.fn() },
      sleepTimer: { onPlayerUpdate: jest.fn() },
    };
    managers = { rpc: { updateFromPlayer: jest.fn() } };

    ctx = {
      store: { get: jest.fn((key, fallback) => fallback), set: jest.fn() },
      logger: { info: jest.fn(), debug: jest.fn(), error: jest.fn(), warn: jest.fn() },
      getService: jest.fn((name) => services[name]),
      getManager: jest.fn((name) => managers[name]),
    };

    setupHistoryHandlers(ctx);
  });

  function listener(channel) {
    const call = ipcMain.on.mock.calls.find(([name]) => name === channel);
    if (!call) throw new Error(`no listener registered for ${channel}`);
    return call[1];
  }

  const payload = {
    title: 'Dark',
    url: 'https://www.netflix.com/watch/80100172',
    playing: true,
    position: 12,
    duration: 3000,
  };

  it('hands every player update to the wake lock and the sleep timer', async () => {
    await listener('player:update')({}, payload);

    expect(services.screenWake.onPlayerUpdate).toHaveBeenCalledWith(payload);
    expect(services.sleepTimer.onPlayerUpdate).toHaveBeenCalledWith(payload);
    expect(managers.rpc.updateFromPlayer).toHaveBeenCalledWith(payload);
    expect(services.history.trackSession).toHaveBeenCalledWith(payload);
    expect(services.playback.autoApplySpeed).toHaveBeenCalledWith(payload);
  });
});
