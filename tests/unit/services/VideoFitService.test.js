jest.mock('../../../src/main/utils/notifications', () =>
  jest.fn().mockImplementation(() => ({ notify: jest.fn() }))
);

const VideoFitService = require('../../../src/main/services/VideoFitService');

describe('VideoFitService', () => {
  let ctx;
  let service;
  let stored;
  let win;

  beforeEach(() => {
    stored = {};
    win = {
      isDestroyed: () => false,
      webContents: {
        insertCSS: jest.fn().mockResolvedValue('key-1'),
        removeInsertedCSS: jest.fn().mockResolvedValue(undefined),
      },
    };
    ctx = {
      store: {
        get: jest.fn((key, fallback) => (key in stored ? stored[key] : fallback)),
        set: jest.fn((key, value) => (stored[key] = value)),
      },
      logger: { error: jest.fn() },
      getMainWindow: () => win,
      getManager: () => null,
    };
    service = new VideoFitService(ctx);
  });

  it('leaves Netflix alone at fit and 100%', async () => {
    await service.apply();
    expect(win.webContents.insertCSS).not.toHaveBeenCalled();
  });

  it('fill covers the player and clips the overflow', () => {
    const css = service.buildCss('fill', 100);
    expect(css).toContain('object-fit: cover');
    expect(css).toContain('width: 100%');
    expect(css).toContain('overflow: hidden');
  });

  it('zoom scales without forcing the size', () => {
    const css = service.buildCss('fit', 133);
    expect(css).toContain('scale(1.33)');
    expect(css).not.toContain('width: 100%');
  });

  it('swaps the old stylesheet out, and removes it going back to fit', async () => {
    await service.set('videoFitMode', 'fill');
    expect(service.insertedKey).toBe('key-1');

    await service.set('videoFitMode', 'fit');
    expect(win.webContents.removeInsertedCSS).toHaveBeenCalledWith('key-1');
    expect(service.insertedKey).toBeNull();
  });

  it('clamps junk from the store', () => {
    stored.videoFitMode = 'sideways';
    stored.videoZoom = 999;
    expect(service.getMode()).toBe('fit');
    expect(service.getZoom()).toBe(200);
  });

  it('cycles the modes and the zoom presets', async () => {
    await service.cycleMode();
    expect(stored.videoFitMode).toBe('fill');

    stored.videoZoom = 125;
    await service.cycleZoom();
    expect(stored.videoZoom).toBe(133);
    stored.videoZoom = 150;
    await service.cycleZoom();
    expect(stored.videoZoom).toBe(100);
  });

  it('returns false when insertCSS throws', async () => {
    stored.videoFitMode = 'fill';
    win.webContents.insertCSS.mockRejectedValueOnce(new Error('boom'));
    await expect(service.apply()).resolves.toBe(false);
  });
});
