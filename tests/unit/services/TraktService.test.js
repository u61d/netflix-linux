const TraktService = require('../../../src/main/services/TraktService');

describe('TraktService', () => {
  let ctx;
  let trakt;
  let stored;

  const ok = (body, status = 200) => ({
    ok: true,
    status,
    json: async () => body,
  });

  const playing = (overrides = {}) => ({
    title: 'Lupin',
    season: null,
    episode: 3,
    episodeTitle: 'Chapter 3',
    position: 300,
    duration: 3000,
    playing: true,
    url: 'https://www.netflix.com/watch/1',
    ...overrides,
  });

  let now;
  const wait = (ms) => {
    now += ms;
  };

  const lastCall = () => global.fetch.mock.calls[global.fetch.mock.calls.length - 1];
  const bodyOf = (call) => JSON.parse(call[1].body);

  beforeEach(() => {
    jest.clearAllMocks();
    now = 1_800_000_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);

    stored = {
      traktEnabled: true,
      traktClientId: 'client-id',
      traktClientSecret: 'secret',
      traktTokens: {
        access_token: 'token',
        refresh_token: 'refresh',
        created_at: Math.floor(Date.now() / 1000),
        expires_in: 7776000,
      },
    };

    ctx = {
      store: {
        get: jest.fn((key, fallback) => (key in stored ? stored[key] : fallback)),
        set: jest.fn((key, value) => {
          stored[key] = value;
        }),
      },
      logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
      getService: jest.fn(),
    };

    global.fetch = jest.fn().mockResolvedValue(ok({}, 201));
    trakt = new TraktService(ctx);
  });

  afterEach(() => {
    trakt.cleanup();
    delete global.fetch;
    Date.now.mockRestore();
  });

  describe('gating', () => {
    it('does nothing when switched off', async () => {
      stored.traktEnabled = false;
      await trakt.onPlayerUpdate(playing());
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('does nothing without a client id', async () => {
      stored.traktClientId = '';
      await trakt.onPlayerUpdate(playing());
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('does nothing when not connected', async () => {
      stored.traktTokens = null;
      await trakt.onPlayerUpdate(playing());
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('ignores trailers on the browse page', async () => {
      const browse = { url: 'https://www.netflix.com/browse', episode: null, episodeTitle: null };
      await trakt.onPlayerUpdate(playing(browse));
      wait(60_000);
      await trakt.onPlayerUpdate(playing(browse));

      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('never scrobbles "Netflix" while the title is not known', async () => {
      const hidden = { title: 'Netflix', episode: null, episodeTitle: null };
      await trakt.onPlayerUpdate(playing(hidden));
      wait(60_000);
      await trakt.onPlayerUpdate(playing(hidden));

      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('ignores an update with no usable position or duration', async () => {
      await trakt.onPlayerUpdate(playing({ duration: 0 }));
      await trakt.onPlayerUpdate(playing({ position: NaN }));
      await trakt.onPlayerUpdate(null);

      expect(global.fetch).not.toHaveBeenCalled();
    });
  });

  describe('identifying what is playing', () => {
    it('uses the season and episode directly when both are known', async () => {
      await trakt.onPlayerUpdate(playing({ season: 2, episode: 5 }));

      const body = bodyOf(lastCall());
      expect(body.show).toEqual({ title: 'Lupin' });
      expect(body.episode).toEqual({ season: 2, number: 5 });
      expect(global.fetch).toHaveBeenCalledTimes(1); // no search needed
    });

    // Netflix gives an episode number with no season, which Trakt cannot use
    it('looks the episode up by name when the season is missing', async () => {
      global.fetch
        .mockResolvedValueOnce(
          ok([
            { show: { title: 'Something Else' }, episode: { season: 9, number: 3 } },
            { show: { title: 'Lupin' }, episode: { season: 1, number: 3 } },
          ])
        )
        .mockResolvedValueOnce(ok({}, 201));

      await trakt.onPlayerUpdate(playing());

      expect(global.fetch.mock.calls[0][0]).toContain('/search/episode?query=Chapter%203');
      expect(bodyOf(lastCall()).episode).toEqual({ season: 1, number: 3 });
    });

    it('rejects a search hit whose episode number disagrees', async () => {
      global.fetch.mockResolvedValueOnce(
        ok([{ show: { title: 'Lupin' }, episode: { season: 1, number: 7 } }])
      );

      await trakt.onPlayerUpdate(playing({ episode: 3 }));

      expect(global.fetch).toHaveBeenCalledTimes(1); // searched, then gave up
      expect(ctx.logger.debug).toHaveBeenCalledWith(expect.stringContaining('could not identify'));
    });

    it('sends nothing when the episode cannot be identified', async () => {
      global.fetch.mockResolvedValueOnce(ok([]));

      await trakt.onPlayerUpdate(playing());

      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('treats something that never shows episode detail as a film', async () => {
      const film = playing({ episode: null, episodeTitle: '', title: 'Glass Onion' });
      await trakt.onPlayerUpdate(film);
      expect(global.fetch).not.toHaveBeenCalled(); // too soon to tell

      wait(16_000);
      await trakt.onPlayerUpdate(film);
      expect(bodyOf(lastCall()).movie).toEqual({ title: 'Glass Onion' });
    });

    it('does not call a series a film because its episode turned up late', async () => {
      await trakt.onPlayerUpdate(playing({ episode: null, episodeTitle: '' }));
      wait(3000);
      await trakt.onPlayerUpdate(playing({ season: 1 }));

      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(bodyOf(lastCall()).movie).toBeUndefined();
      expect(bodyOf(lastCall()).episode).toEqual({ season: 1, number: 3 });
    });

    it('searches again after a lookup that failed', async () => {
      global.fetch.mockRejectedValueOnce(new Error('offline'));
      await trakt.onPlayerUpdate(playing());

      wait(31_000);
      global.fetch.mockResolvedValueOnce(
        ok([{ show: { title: 'Lupin' }, episode: { season: 1, number: 3 } }])
      );
      await trakt.onPlayerUpdate(playing());

      expect(lastCall()[0]).toContain('/scrobble/start');
    });

    it('caches the lookup rather than searching every second', async () => {
      global.fetch
        .mockResolvedValueOnce(
          ok([{ show: { title: 'Lupin' }, episode: { season: 1, number: 3 } }])
        )
        .mockResolvedValue(ok({}, 201));

      await trakt.onPlayerUpdate(playing({ position: 300 }));
      await trakt.onPlayerUpdate(playing({ position: 400, playing: false }));

      const searches = global.fetch.mock.calls.filter((call) =>
        String(call[0]).includes('/search/')
      );
      expect(searches).toHaveLength(1);
    });
  });

  describe('scrobbling', () => {
    beforeEach(() => {
      stored.traktTokens.access_token = 'token';
    });

    it('starts while playing', async () => {
      await trakt.onPlayerUpdate(playing({ season: 1 }));

      expect(lastCall()[0]).toContain('/scrobble/start');
      expect(bodyOf(lastCall()).progress).toBe(10);
    });

    it('pauses when playback stops', async () => {
      await trakt.onPlayerUpdate(playing({ season: 1 }));
      await trakt.onPlayerUpdate(playing({ season: 1, playing: false }));

      expect(lastCall()[0]).toContain('/scrobble/pause');
    });

    it('stops once far enough in for Trakt to count it watched', async () => {
      await trakt.onPlayerUpdate(playing({ season: 1, position: 2700 }));

      expect(lastCall()[0]).toContain('/scrobble/stop');
    });

    it('does not keep repeating the same action', async () => {
      await trakt.onPlayerUpdate(playing({ season: 1, position: 300 }));
      await trakt.onPlayerUpdate(playing({ season: 1, position: 310 }));
      await trakt.onPlayerUpdate(playing({ season: 1, position: 320 }));

      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('says nothing more once an item has been marked watched', async () => {
      await trakt.onPlayerUpdate(playing({ season: 1, position: 2700 }));
      global.fetch.mockClear();

      await trakt.onPlayerUpdate(playing({ season: 1, position: 2800 }));
      await trakt.onPlayerUpdate(playing({ season: 1, position: 2900, playing: false }));

      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('starts again for a different episode', async () => {
      await trakt.onPlayerUpdate(playing({ season: 1, episode: 3, position: 2700 }));
      global.fetch.mockClear();

      await trakt.onPlayerUpdate(playing({ season: 1, episode: 4, position: 10 }));

      expect(lastCall()[0]).toContain('/scrobble/start');
    });

    it('sends the api key and bearer token', async () => {
      await trakt.onPlayerUpdate(playing({ season: 1 }));

      expect(lastCall()[1].headers).toMatchObject({
        'trakt-api-key': 'client-id',
        'trakt-api-version': '2',
        Authorization: 'Bearer token',
      });
    });

    it('swallows a failed scrobble', async () => {
      global.fetch.mockResolvedValue({ ok: false, status: 502, json: async () => ({}) });

      await expect(trakt.onPlayerUpdate(playing({ season: 1 }))).resolves.toBeUndefined();
      expect(ctx.logger.warn).toHaveBeenCalled();
    });
  });

  describe('when Trakt is struggling', () => {
    const fail = (status, headers = {}) => ({
      ok: false,
      status,
      headers: { get: (name) => headers[name] ?? null },
      json: async () => ({}),
    });
    const update = (position) => trakt.onPlayerUpdate(playing({ season: 1, position }));

    it('backs off instead of retrying every second', async () => {
      global.fetch.mockResolvedValue(fail(502));
      for (let i = 0; i < 100; i += 1) {
        await update(100 + i);
        wait(1000);
      }

      // at 0s, 30s and 90s
      expect(global.fetch).toHaveBeenCalledTimes(3);
    });

    it('waits as long as a rate limit asks for', async () => {
      global.fetch.mockResolvedValueOnce(fail(429, { 'retry-after': '120' }));
      await update(100);

      wait(110_000);
      await update(210);
      expect(global.fetch).toHaveBeenCalledTimes(1);

      wait(11_000);
      await update(221);
      expect(global.fetch).toHaveBeenCalledTimes(2);
    });

    it.each([404, 409, 422])('does not ask again after a %i', async (status) => {
      global.fetch.mockResolvedValue(fail(status));
      await update(100);
      await update(101);

      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('sends one request at a time, and still sends a pause that lands during it', async () => {
      let finish;
      global.fetch.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));

      const first = update(100);
      await trakt.onPlayerUpdate(playing({ season: 1, position: 101 }));
      await trakt.onPlayerUpdate(playing({ season: 1, position: 101, playing: false }));
      await Promise.resolve();
      expect(global.fetch).toHaveBeenCalledTimes(1);

      finish(ok({}, 201));
      await first;

      expect(global.fetch).toHaveBeenCalledTimes(2);
      expect(lastCall()[0]).toContain('/scrobble/pause');
    });
  });

  describe('tokens', () => {
    it('refreshes one that is about to expire', async () => {
      stored.traktTokens.created_at = Math.floor(Date.now() / 1000) - 7776000;
      global.fetch
        .mockResolvedValueOnce(
          ok({
            access_token: 'fresh',
            refresh_token: 'refresh2',
            created_at: Math.floor(Date.now() / 1000),
            expires_in: 7776000,
          })
        )
        .mockResolvedValue(ok({}, 201));

      await trakt.onPlayerUpdate(playing({ season: 1 }));

      expect(global.fetch.mock.calls[0][0]).toContain('/oauth/token');
      expect(stored.traktTokens.access_token).toBe('fresh');
      expect(lastCall()[1].headers.Authorization).toBe('Bearer fresh');
    });

    it('carries on with the old token if the refresh fails', async () => {
      stored.traktTokens.created_at = Math.floor(Date.now() / 1000) - 7776000;
      global.fetch
        .mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) })
        .mockResolvedValue(ok({}, 201));

      await trakt.onPlayerUpdate(playing({ season: 1 }));

      expect(lastCall()[1].headers.Authorization).toBe('Bearer token');
      expect(ctx.logger.warn).toHaveBeenCalledWith(
        'Trakt token refresh failed:',
        expect.any(String)
      );
    });
  });

  describe('device auth', () => {
    it('refuses without a client id and secret', async () => {
      stored.traktClientId = '';
      await expect(trakt.beginDeviceAuth()).rejects.toThrow(/client ID and secret/);
    });

    it('returns the code for the user to type in', async () => {
      global.fetch.mockResolvedValueOnce(
        ok({
          device_code: 'device',
          user_code: 'ABC123',
          verification_url: 'https://trakt.tv/activate',
          expires_in: 600,
          interval: 5,
        })
      );

      const result = await trakt.beginDeviceAuth();

      expect(result).toMatchObject({
        userCode: 'ABC123',
        verificationUrl: 'https://trakt.tv/activate',
      });
      expect(trakt.status().pendingCode).toBe('ABC123');
    });

    it('disconnect clears the tokens', () => {
      expect(trakt.disconnect()).toMatchObject({ connected: false });
      expect(stored.traktTokens).toBeNull();
    });
  });

  describe('status', () => {
    it('reports what is set up', () => {
      expect(trakt.status()).toMatchObject({
        enabled: true,
        configured: true,
        connected: true,
      });
    });

    it('reports an unconfigured install', () => {
      stored.traktClientId = '';
      stored.traktClientSecret = '';
      stored.traktTokens = null;

      expect(trakt.status()).toMatchObject({ configured: false, connected: false });
    });
  });
});
