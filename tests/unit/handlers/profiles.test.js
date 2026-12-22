const { ipcMain } = require('electron');
const setupProfilesHandlers = require('../../../src/main/handlers/profiles');

jest.mock('electron', () => ({
  ipcMain: {
    handle: jest.fn(),
    on: jest.fn(),
  },
}));

jest.mock('../../../src/main/utils/notifications', () =>
  jest.fn().mockImplementation(() => ({ notify: jest.fn() }))
);

describe('Profiles Handlers', () => {
  let ctx;
  let win;
  let windowManager;
  let history;

  beforeEach(() => {
    jest.clearAllMocks();

    win = {
      loadURL: jest.fn().mockResolvedValue(undefined),
      isDestroyed: jest.fn().mockReturnValue(false),
      webContents: {
        session: {
          clearStorageData: jest.fn().mockResolvedValue(undefined),
        },
      },
    };

    windowManager = { replaceMainWindow: jest.fn() };
    history = { cleanup: jest.fn() };

    ctx = {
      store: {
        get: jest.fn(),
        set: jest.fn(),
      },
      logger: {
        info: jest.fn(),
        debug: jest.fn(),
        error: jest.fn(),
      },
      getMainWindow: jest.fn().mockReturnValue(win),
      getManager: jest.fn((name) => (name === 'window' ? windowManager : null)),
      getService: jest.fn((name) => (name === 'history' ? history : null)),
    };

    setupProfilesHandlers(ctx);
  });

  function getHandler(channel) {
    const call = ipcMain.handle.mock.calls.find(([name]) => name === channel);
    return call ? call[1] : null;
  }

  describe('switch-profile', () => {
    beforeEach(() => {
      ctx.store.get.mockImplementation((key, fallback) => {
        if (key === 'profiles') {
          return {
            default: { name: 'Default', url: 'https://www.netflix.com/' },
            work: { name: 'Work', url: 'https://www.netflix.com/work' },
          };
        }
        if (key === 'currentProfile') return 'default';
        return fallback;
      });
    });

    it('opens the other profile in its own window and keeps the old login', async () => {
      await getHandler('switch-profile')(null, 'work');

      expect(ctx.store.set).toHaveBeenCalledWith('currentProfile', 'work');
      expect(windowManager.replaceMainWindow).toHaveBeenCalledTimes(1);
      expect(win.webContents.session.clearStorageData).not.toHaveBeenCalled();

      // the new window reads currentProfile
      expect(ctx.store.set.mock.invocationCallOrder[0]).toBeLessThan(
        windowManager.replaceMainWindow.mock.invocationCallOrder[0]
      );
    });

    it('saves what was being watched first', async () => {
      await getHandler('switch-profile')(null, 'work');
      expect(history.cleanup).toHaveBeenCalled();
    });

    it('does nothing for the profile already in use', async () => {
      await getHandler('switch-profile')(null, 'default');
      expect(windowManager.replaceMainWindow).not.toHaveBeenCalled();
    });

    it('works from the Profiles menu as well', async () => {
      const [, fromMenu] = ipcMain.on.mock.calls.find(
        ([name]) => name === 'switch-profile-internal'
      );
      await fromMenu(null, 'work');
      expect(windowManager.replaceMainWindow).toHaveBeenCalledTimes(1);
    });

    it('leaves a profile that is deleted while in use', async () => {
      ctx.store.get.mockImplementation((key, fallback) => {
        if (key === 'profiles') return { default: { name: 'Default' }, work: { name: 'Work' } };
        if (key === 'currentProfile') return 'work';
        return fallback;
      });
      await getHandler('delete-profile')(null, 'work');

      expect(ctx.store.set).toHaveBeenCalledWith('currentProfile', 'default');
      expect(windowManager.replaceMainWindow).toHaveBeenCalledTimes(1);
    });

    it('should reject non-existent profile', async () => {
      const handler = getHandler('switch-profile');

      await expect(handler(null, 'nonexistent')).rejects.toThrow(
        /Profile "nonexistent" not found\. Available profiles:/
      );
    });

    it('should sanitize profile ID', async () => {
      const handler = getHandler('switch-profile');
      await expect(
        handler(null, 'work<script>alert(1)</script>')
      ).rejects.toThrow(/Profile .* not found\. Available profiles:/);
    });
  });
});