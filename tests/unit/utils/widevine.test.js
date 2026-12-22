function load(components) {
  let waitForWidevine;
  jest.isolateModules(() => {
    jest.doMock('electron', () => ({ components }));
    ({ waitForWidevine } = require('../../../src/main/utils/widevine'));
  });
  return waitForWidevine;
}

describe('waitForWidevine', () => {
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const status = () => ({ cdm: { status: 'new', version: '4.10.1' } });

  beforeEach(() => jest.clearAllMocks());

  it('waits until the CDM is installed', async () => {
    let install;
    const whenReady = () => new Promise((resolve) => (install = resolve));
    const done = jest.fn();
    const waiting = load({ WIDEVINE_CDM_ID: 'cdm', status, whenReady })(logger).then(done);

    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();

    install([]);
    await waiting;
    expect(done).toHaveBeenCalledWith(true);
    expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('4.10.1'));
  });

  it('gives up waiting rather than never opening a window', async () => {
    const wait = load({ status, whenReady: () => new Promise(() => {}) });
    await expect(wait(logger, 5)).resolves.toBe(false);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('says why an install failed', async () => {
    const error = Object.assign(new Error('Failed'), { errors: [new Error('Update check error')] });
    const wait = load({ status, whenReady: () => Promise.reject(error) });

    await expect(wait(logger)).resolves.toBe(false);
    expect(logger.error).toHaveBeenCalledWith(expect.any(String), 'Update check error');
  });

  it('copes with an Electron that has no components', async () => {
    await expect(load(undefined)(logger)).resolves.toBe(false);
    expect(logger.warn).toHaveBeenCalled();
  });
});
