jest.mock('electron-store', () => jest.fn().mockImplementation(() => ({ store: {} })));
jest.mock('../../src/main/utils/logger', () =>
  jest.fn().mockImplementation(() => ({ setLevel: jest.fn(), info: jest.fn(), error: jest.fn() }))
);
jest.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));

const AppContext = require('../../src/main/AppContext');

describe('AppContext cleanup', () => {
  it('cleans up everything, even after one of them throws', async () => {
    const ctx = new AppContext();
    const history = { cleanup: jest.fn() };
    const mpris = { cleanup: jest.fn().mockResolvedValue(undefined) };

    ctx.registerService('broken', {
      cleanup: () => {
        throw new Error('gone');
      },
    });
    ctx.registerService('history', history);
    ctx.registerService('noCleanup', {});
    ctx.registerManager('mpris', mpris);

    await ctx.cleanup();

    expect(history.cleanup).toHaveBeenCalled();
    expect(mpris.cleanup).toHaveBeenCalled();
    expect(ctx.logger.error).toHaveBeenCalledTimes(1);
  });
});
