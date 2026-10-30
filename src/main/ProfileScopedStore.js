// Settings that belong to whoever is watching rather than to the install.
// Two people sharing the app want their own speed, subtitles and skip
// preferences; they do not want their own update channel or crash counter.
const PROFILE_SCOPED_KEYS = new Set([
  'playbackSpeed',
  'autoSkipIntro',
  'autoSkipRecap',
  'autoSkipCredits',
  'autoNextEpisode',
  'autoPauseOnBlur',
  'pauseOnLock',
  'sessionRestoreEnabled',
  'lastSessionState',
  'discordEnabled',
  'mprisEnabled',
  'healthReminder',
  'reminderInterval',
  'showDetailedStats',
  'networkMetricsEnabled',
  'uiTheme',
  'compactMode',
  'subtitleCustomizationEnabled',
  'subtitleFontSize',
  'subtitleFontFamily',
  'subtitleTextColor',
  'subtitleBackgroundColor',
  'subtitleBackgroundOpacity',
  'subtitleEdgeStyle',
  'subtitleVerticalOffset',
]);

const STORAGE_KEY = 'profileSettings';

/**
 * Gives each profile its own copy of the settings above, and leaves
 * everything else shared.
 *
 * Also caches. conf re-reads and re-parses the settings file on every get, so
 * one AutoSkipper tick was five synchronous disk reads and ipcTrace did one
 * per IPC message. Nothing else writes to the file while the app runs — there
 * is a single-instance lock, and every write in the app goes through here —
 * so the parsed store is held until we change it.
 */
class ProfileScopedStore {
  constructor(store) {
    this.store = store;
    this.snapshot = null;
  }

  all() {
    if (!this.snapshot) this.snapshot = this.store.store;
    return this.snapshot;
  }

  invalidate() {
    this.snapshot = null;
  }

  profileId() {
    const id = this.all().currentProfile;
    return id ? String(id) : 'default';
  }

  isScoped(key) {
    return PROFILE_SCOPED_KEYS.has(key);
  }

  profileValues() {
    const byProfile = this.all()[STORAGE_KEY];
    if (!byProfile || typeof byProfile !== 'object') return {};
    const values = byProfile[this.profileId()];
    return values && typeof values === 'object' ? values : {};
  }

  get(key, fallback) {
    if (this.isScoped(key)) {
      const scoped = this.profileValues()[key];
      if (scoped !== undefined) return scoped;
    }

    // A profile that has never set the key falls back to the shared value, so
    // an existing install keeps the settings it already had.
    const value = this.all()[key];
    return value === undefined ? fallback : value;
  }

  set(key, value) {
    if (this.isScoped(key)) {
      const byProfile = this.all()[STORAGE_KEY];
      const existing = byProfile && typeof byProfile === 'object' ? byProfile : {};
      const id = this.profileId();
      this.store.set(STORAGE_KEY, {
        ...existing,
        [id]: { ...(existing[id] || {}), [key]: value },
      });
    } else {
      this.store.set(key, value);
    }

    this.invalidate();
  }

  delete(key) {
    if (this.isScoped(key)) {
      const byProfile = this.all()[STORAGE_KEY];
      const existing = byProfile && typeof byProfile === 'object' ? byProfile : {};
      const id = this.profileId();
      const values = { ...(existing[id] || {}) };
      delete values[key];
      this.store.set(STORAGE_KEY, { ...existing, [id]: values });
    } else {
      this.store.delete(key);
    }

    this.invalidate();
  }

  /** Everything this profile has set, for diagnostics. */
  overridesForCurrentProfile() {
    return { ...this.profileValues() };
  }
}

module.exports = ProfileScopedStore;
module.exports.PROFILE_SCOPED_KEYS = PROFILE_SCOPED_KEYS;
