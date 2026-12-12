const { PLAYER_SELECTORS } = require('../../config/selectors');
const NotificationService = require('../utils/notifications');

// Netflix always letterboxes, which leaves bars on both sides of a 16:9
// episode on a 21:9 monitor. Zoom is for films with the bars baked into the
// picture, which "fill" can't remove.
const MODES = {
  fit: { label: 'Fit', objectFit: 'contain' },
  fill: { label: 'Fill', objectFit: 'cover' },
  stretch: { label: 'Stretch', objectFit: 'fill' },
};
const ZOOM_PRESETS = [100, 110, 120, 133, 150];

class VideoFitService {
  constructor(ctx) {
    this.ctx = ctx;
    this.insertedKey = null;
    this.notifier = new NotificationService(ctx);
  }

  getMode() {
    const mode = this.ctx.store.get('videoFitMode', 'fit');
    return MODES[mode] ? mode : 'fit';
  }

  getZoom() {
    const zoom = Math.round(Number(this.ctx.store.get('videoZoom', 100)));
    return Number.isFinite(zoom) ? Math.max(100, Math.min(200, zoom)) : 100;
  }

  buildCss(mode, zoom) {
    if (mode === 'fit' && zoom === 100) return null;

    // the element has to span the player for object-fit to have room
    const size = mode === 'fit' ? '' : 'width: 100% !important; height: 100% !important;';
    const scale = zoom === 100 ? '' : `transform: scale(${(zoom / 100).toFixed(2)}) !important;`;

    return `
      ${PLAYER_SELECTORS.video} {
        object-fit: ${MODES[mode].objectFit} !important;
        ${size}
        ${scale}
      }
      ${PLAYER_SELECTORS.videoContainer} {
        overflow: hidden !important;
      }
    `;
  }

  async apply() {
    const win = this.ctx.getMainWindow();
    if (!win || win.isDestroyed()) return false;

    try {
      if (this.insertedKey) {
        await win.webContents.removeInsertedCSS(this.insertedKey).catch(() => {});
        this.insertedKey = null;
      }
      const css = this.buildCss(this.getMode(), this.getZoom());
      if (css) this.insertedKey = await win.webContents.insertCSS(css);
      return true;
    } catch (error) {
      this.ctx.logger.error('Failed to apply video fit:', error);
      return false;
    }
  }

  async set(key, value) {
    this.ctx.store.set(key, value);
    await this.apply();
    const zoom = this.getZoom();
    this.notifier.notify({
      title: 'Video Fit',
      body: `${MODES[this.getMode()].label}${zoom === 100 ? '' : `, ${zoom}%`}`,
      priority: 'high',
    });
    this.ctx.getManager('menu')?.update();
  }

  cycleMode() {
    const modes = Object.keys(MODES);
    return this.set('videoFitMode', modes[(modes.indexOf(this.getMode()) + 1) % modes.length]);
  }

  cycleZoom() {
    const next = ZOOM_PRESETS.find((zoom) => zoom > this.getZoom()) ?? 100;
    return this.set('videoZoom', next);
  }

  menuItem() {
    const mode = this.getMode();
    const zoom = this.getZoom();
    return {
      label: 'Video Fit',
      submenu: [
        ...Object.entries(MODES).map(([id, { label }]) => ({
          label: id === mode ? `✓ ${label}` : label,
          click: () => this.set('videoFitMode', id),
        })),
        { type: 'separator' },
        ...ZOOM_PRESETS.map((preset) => ({
          label: preset === zoom ? `✓ Zoom ${preset}%` : `Zoom ${preset}%`,
          click: () => this.set('videoZoom', preset),
        })),
      ],
    };
  }

  cleanup() {
    this.insertedKey = null;
  }
}

VideoFitService.ZOOM_PRESETS = ZOOM_PRESETS;

module.exports = VideoFitService;
