const Store = require('electron-store');
const { DEFAULTS } = require('../config/defaults');
const Logger = require('./utils/logger');
const ProfileScopedStore = require('./ProfileScopedStore');

class AppContext {
  constructor() {
    // Wrapped so the per-profile settings resolve without every call site
    // having to know about profiles.
    this.store = new ProfileScopedStore(new Store({ name: 'settings', defaults: DEFAULTS }));
    this.logger = new Logger();
    this.logger.setLevel(this.store.get('debugMode', false) ? 'debug' : 'info');
    this.mainWindow = null;
    this.managers = {};
    this.services = {};
  }

  setMainWindow(window) {
    this.mainWindow = window;
  }

  getMainWindow() {
    return this.mainWindow;
  }

  registerManager(name, manager) {
    this.managers[name] = manager;
  }

  getManager(name) {
    return this.managers[name];
  }

  registerService(name, service) {
    this.services[name] = service;
  }

  getService(name) {
    return this.services[name];
  }

  async cleanup() {
    this.logger.info('Cleaning up application context');

    // keep going if one throws, history still needs saving
    for (const [name, item] of [
      ...Object.entries(this.services),
      ...Object.entries(this.managers),
    ]) {
      try {
        await item.cleanup?.();
      } catch (error) {
        this.logger.error(`Cleanup of ${name} failed:`, error);
      }
    }
  }
}

module.exports = AppContext;
