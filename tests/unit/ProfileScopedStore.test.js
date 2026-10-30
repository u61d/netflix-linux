const ProfileScopedStore = require('../../src/main/ProfileScopedStore');

// Stands in for conf: a plain object behind the same get/set/delete, counting
// reads so the caching can be asserted
function fakeStore(initial = {}) {
  let data = { ...initial };
  return {
    reads: 0,
    get store() {
      this.reads += 1;
      return JSON.parse(JSON.stringify(data));
    },
    get: jest.fn((key, fallback) => (key in data ? data[key] : fallback)),
    set: jest.fn((key, value) => {
      data[key] = value;
    }),
    delete: jest.fn((key) => {
      delete data[key];
    }),
    raw: () => data,
  };
}

describe('ProfileScopedStore', () => {
  let backing;
  let store;

  beforeEach(() => {
    backing = fakeStore({ currentProfile: 'default', playbackSpeed: 1, updateChannel: 'stable' });
    store = new ProfileScopedStore(backing);
  });

  describe('shared settings', () => {
    it('reads one straight through', () => {
      expect(store.get('updateChannel')).toBe('stable');
    });

    it('writes one straight through, not under a profile', () => {
      store.set('updateChannel', 'beta');

      expect(backing.set).toHaveBeenCalledWith('updateChannel', 'beta');
      expect(backing.raw().profileSettings).toBeUndefined();
    });

    it('falls back when the key is not there', () => {
      expect(store.get('neverSet', 'fallback')).toBe('fallback');
      expect(store.get('neverSet')).toBeUndefined();
    });

    it('deletes straight through', () => {
      store.delete('updateChannel');
      expect(backing.delete).toHaveBeenCalledWith('updateChannel');
    });
  });

  describe('per-profile settings', () => {
    it('writes under the current profile', () => {
      store.set('playbackSpeed', 1.5);

      expect(backing.raw().profileSettings).toEqual({ default: { playbackSpeed: 1.5 } });
      expect(store.get('playbackSpeed')).toBe(1.5);
    });

    it('keeps profiles apart', () => {
      store.set('playbackSpeed', 1.5);

      backing.set('currentProfile', 'work');
      store.invalidate();
      expect(store.get('playbackSpeed')).toBe(1);

      store.set('playbackSpeed', 2);
      expect(store.get('playbackSpeed')).toBe(2);

      backing.set('currentProfile', 'default');
      store.invalidate();
      expect(store.get('playbackSpeed')).toBe(1.5);
    });

    // an existing install should not lose the settings it already had the
    // first time a profile is used
    it('falls back to the shared value until the profile sets its own', () => {
      expect(store.get('playbackSpeed')).toBe(1);

      store.set('playbackSpeed', 2);
      expect(store.get('playbackSpeed')).toBe(2);
    });

    it('uses the fallback when neither the profile nor the shared value is set', () => {
      expect(store.get('subtitleFontSize', 'medium')).toBe('medium');
    });

    it('keeps a stored false or zero rather than treating it as unset', () => {
      store.set('autoSkipIntro', false);
      store.set('subtitleVerticalOffset', 0);

      expect(store.get('autoSkipIntro', true)).toBe(false);
      expect(store.get('subtitleVerticalOffset', 10)).toBe(0);
    });

    it("deletes only this profile's value", () => {
      store.set('playbackSpeed', 2);
      store.delete('playbackSpeed');

      expect(store.get('playbackSpeed')).toBe(1); // back to the shared one
    });

    it('does not disturb another profile when writing', () => {
      backing.set('profileSettings', { work: { playbackSpeed: 3 } });
      store.invalidate();

      store.set('playbackSpeed', 1.5);

      expect(backing.raw().profileSettings).toEqual({
        work: { playbackSpeed: 3 },
        default: { playbackSpeed: 1.5 },
      });
    });

    it('lists what the current profile has overridden', () => {
      store.set('playbackSpeed', 2);
      store.set('uiTheme', 'ocean');

      expect(store.overridesForCurrentProfile()).toEqual({ playbackSpeed: 2, uiTheme: 'ocean' });
    });
  });

  describe('odd stored shapes', () => {
    it('copes with profileSettings being the wrong type', () => {
      for (const junk of ['nope', 42, null, []]) {
        backing.set('profileSettings', junk);
        store.invalidate();
        expect(() => store.get('playbackSpeed')).not.toThrow();
      }
    });

    it('falls back to the default profile id when none is set', () => {
      backing.delete('currentProfile');
      store.invalidate();

      expect(store.profileId()).toBe('default');
    });

    it('handles a profile id with dots in it', () => {
      backing.set('currentProfile', 'my.profile.v2');
      store.invalidate();

      store.set('playbackSpeed', 2.5);

      expect(backing.raw().profileSettings['my.profile.v2']).toEqual({ playbackSpeed: 2.5 });
      expect(store.get('playbackSpeed')).toBe(2.5);
    });
  });

  // conf re-reads and parses the settings file on every get
  describe('caching', () => {
    it('reads the file once for many gets', () => {
      backing.reads = 0;

      for (let i = 0; i < 20; i += 1) {
        store.get('autoSkipIntro', true);
        store.get('updateChannel');
      }

      expect(backing.reads).toBe(1);
    });

    it('picks up its own writes', () => {
      store.get('playbackSpeed');
      store.set('playbackSpeed', 3);

      expect(store.get('playbackSpeed')).toBe(3);
    });

    it('re-reads after an explicit invalidate', () => {
      store.get('updateChannel');
      const before = backing.reads;

      store.invalidate();
      store.get('updateChannel');

      expect(backing.reads).toBe(before + 1);
    });
  });
});
