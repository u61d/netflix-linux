const { isEpisode, isGenericTitle, isWatchUrl } = require('../../shared/mediaMetadata');

const API = 'https://api.trakt.tv';
const API_VERSION = '2';

// Trakt treats anything past this as watched when a stop is sent.
const FINISHED_PERCENT = 80;

// Scrobbles are rate limited at the far end and repeating one says nothing
// new, so a given action is only sent again after this long.
const RESEND_AFTER_MS = 60_000;

const REQUEST_TIMEOUT_MS = 15_000;

// doubles after every failed request
const RETRY_BASE_MS = 30_000;
const RETRY_MAX_MS = 15 * 60_000;

// episode info can load after the title, so wait a bit before calling it a movie
const FILM_SETTLE_MS = 15_000;

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Scrobbles to Trakt: start when playback begins, pause when it stops, and
 * stop once far enough in that Trakt will mark it watched.
 *
 * Identifying the episode is the awkward part. Trakt wants a season and an
 * episode number, and Netflix's player only shows the episode number, so when
 * the season is missing the episode is looked up by its name instead and the
 * answer cached. Nothing is sent unless the item is identified: a wrong
 * scrobble is worse than none.
 */
class TraktService {
  constructor(ctx) {
    this.ctx = ctx;
    this.resolved = new Map();
    this.current = null;
    this.deviceAuth = null;
    this.sending = false;
    this.pending = null;
    this.failures = 0;
    this.retryAt = 0;
    this.filmCandidate = null;
  }

  enabled() {
    return Boolean(this.ctx.store.get('traktEnabled', false)) && Boolean(this.clientId());
  }

  clientId() {
    return this.ctx.store.get('traktClientId', '') || '';
  }

  clientSecret() {
    return this.ctx.store.get('traktClientSecret', '') || '';
  }

  tokens() {
    return this.ctx.store.get('traktTokens', null);
  }

  connected() {
    return Boolean(this.tokens()?.access_token);
  }

  status() {
    const tokens = this.tokens();
    return {
      enabled: Boolean(this.ctx.store.get('traktEnabled', false)),
      configured: Boolean(this.clientId() && this.clientSecret()),
      connected: this.connected(),
      expiresAt: tokens ? (tokens.created_at + tokens.expires_in) * 1000 : null,
      pendingCode: this.deviceAuth?.userCode || null,
    };
  }

  async request(path, { method = 'GET', body = null, auth = true } = {}) {
    const headers = {
      'Content-Type': 'application/json',
      'trakt-api-version': API_VERSION,
      'trakt-api-key': this.clientId(),
    };

    if (auth) {
      const token = await this.validToken();
      if (!token) throw new Error('Not connected to Trakt');
      headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(`${API}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      const error = new Error(`Trakt ${method} ${path} failed: ${response.status}`);
      error.status = response.status;
      error.retryAfterMs = (Number(response.headers?.get('retry-after')) || 0) * 1000;
      throw error;
    }

    // 204 carries no body; scrobble replies do
    return response.status === 204 ? null : response.json();
  }

  /** Refreshes shortly before expiry rather than waiting for a 401. */
  async validToken() {
    const tokens = this.tokens();
    if (!tokens?.access_token) return null;

    const expiresAt = (tokens.created_at + tokens.expires_in) * 1000;
    if (Date.now() < expiresAt - 60_000) return tokens.access_token;
    if (!tokens.refresh_token) return tokens.access_token;

    try {
      const refreshed = await this.request('/oauth/token', {
        method: 'POST',
        auth: false,
        body: {
          refresh_token: tokens.refresh_token,
          client_id: this.clientId(),
          client_secret: this.clientSecret(),
          grant_type: 'refresh_token',
        },
      });
      this.ctx.store.set('traktTokens', refreshed);
      this.ctx.logger.info('Trakt token refreshed');
      return refreshed.access_token;
    } catch (error) {
      this.ctx.logger.warn('Trakt token refresh failed:', error.message);
      return tokens.access_token;
    }
  }

  /**
   * Starts the device flow. Returns the code for the user to type in; the
   * polling carries on in the background.
   */
  async beginDeviceAuth() {
    if (!this.clientId() || !this.clientSecret()) {
      throw new Error('Set a Trakt client ID and secret first');
    }

    const result = await this.request('/oauth/device/code', {
      method: 'POST',
      auth: false,
      body: { client_id: this.clientId() },
    });

    this.deviceAuth = {
      userCode: result.user_code,
      verificationUrl: result.verification_url,
      expiresAt: Date.now() + result.expires_in * 1000,
      intervalMs: Math.max(1, result.interval) * 1000,
      deviceCode: result.device_code,
    };

    this.pollForToken();

    return {
      userCode: result.user_code,
      verificationUrl: result.verification_url,
      expiresIn: result.expires_in,
    };
  }

  async pollForToken() {
    const auth = this.deviceAuth;
    if (!auth) return;

    if (Date.now() >= auth.expiresAt) {
      this.ctx.logger.warn('Trakt device code expired before it was approved');
      this.deviceAuth = null;
      return;
    }

    try {
      const tokens = await this.request('/oauth/device/token', {
        method: 'POST',
        auth: false,
        body: {
          code: auth.deviceCode,
          client_id: this.clientId(),
          client_secret: this.clientSecret(),
        },
      });

      this.ctx.store.set('traktTokens', tokens);
      this.deviceAuth = null;
      this.ctx.logger.info('Connected to Trakt');
      return;
    } catch {
      // 400 just means "not approved yet", which is the normal case while the
      // user is still typing the code in
    }

    this.pollTimer = setTimeout(() => this.pollForToken(), auth.intervalMs);
  }

  disconnect() {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = null;
    this.deviceAuth = null;
    this.ctx.store.set('traktTokens', null);
    this.current = null;
    this.pending = null;
    this.failures = 0;
    this.retryAt = 0;
    this.ctx.logger.info('Disconnected from Trakt');
    return this.status();
  }

  itemKey(player) {
    return [
      player.title,
      player.season ?? '',
      player.episode ?? '',
      player.episodeTitle ?? '',
    ].join('|');
  }

  /**
   * Turns what the player gave us into something Trakt can identify, or null.
   */
  async resolveItem(player) {
    const title = String(player.title || '').trim();
    if (!title) return null;

    const key = this.itemKey(player);
    if (this.resolved.has(key)) return this.resolved.get(key);

    const item = await this.lookUp(player, title);
    this.resolved.set(key, item);
    return item;
  }

  async lookUp(player, title) {
    if (!isEpisode(player)) {
      return { movie: { title } };
    }

    if (Number.isInteger(player.season) && Number.isInteger(player.episode)) {
      return { show: { title }, episode: { season: player.season, number: player.episode } };
    }

    // Netflix usually shows an episode number with no season, which Trakt
    // cannot use, so find the episode by name and take the season from there.
    const episodeTitle = String(player.episodeTitle || '').trim();
    if (!episodeTitle) return null;

    // let errors throw here so a failed search isn't cached as "not found"
    const results = await this.request(
      `/search/episode?query=${encodeURIComponent(episodeTitle)}&limit=20`,
      { auth: false }
    );

    const wanted = normalize(title);
    const match = (results || []).find((entry) => {
      if (normalize(entry?.show?.title) !== wanted) return false;
      if (!Number.isInteger(entry?.episode?.season)) return false;
      // when we do know the episode number, insist it agrees
      if (Number.isInteger(player.episode) && entry.episode.number !== player.episode) {
        return false;
      }
      return true;
    });

    if (!match) {
      this.ctx.logger.debug(`Trakt could not identify "${title}" / "${episodeTitle}"`);
      return null;
    }

    return {
      show: { title: match.show.title },
      episode: { season: match.episode.season, number: match.episode.number },
    };
  }

  mightStillBeEpisode(player, key) {
    if (isEpisode(player)) {
      this.filmCandidate = null;
      return false;
    }
    if (this.filmCandidate?.key !== key) {
      this.filmCandidate = { key, since: Date.now() };
    }
    return Date.now() - this.filmCandidate.since < FILM_SETTLE_MS;
  }

  /** Fed from the renderer's player:update. */
  async onPlayerUpdate(player) {
    if (!this.enabled() || !this.connected() || !player) return;
    // skip trailers and videos we don't have a title for yet
    if (!isWatchUrl(player.url) || isGenericTitle(player.title)) return;

    // one request at a time, but keep the latest update so we don't miss a pause
    if (this.sending) {
      this.pending = player;
      return;
    }

    this.sending = true;
    try {
      await this.scrobble(player);
    } finally {
      this.sending = false;
    }

    const next = this.pending;
    this.pending = null;
    if (next) await this.onPlayerUpdate(next);
  }

  async scrobble(player) {
    if (Date.now() < this.retryAt) return;

    const { position, duration } = player;
    if (!Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0) return;

    const progress = Math.min(100, Math.max(0, (position / duration) * 100));
    const action = progress >= FINISHED_PERCENT ? 'stop' : player.playing ? 'start' : 'pause';
    const key = this.itemKey(player);

    if (this.mightStillBeEpisode(player, key)) return;
    if (!this.shouldSend(key, action)) return;

    try {
      const item = await this.resolveItem(player);
      if (!item) return;

      await this.request(`/scrobble/${action}`, {
        method: 'POST',
        body: { ...item, progress: Math.round(progress * 100) / 100 },
      });

      this.current = { key, action, sentAt: Date.now() };
      this.failures = 0;
      this.ctx.logger.debug(`Trakt scrobble ${action}: ${player.title} (${Math.round(progress)}%)`);
    } catch (error) {
      this.ctx.logger.warn(`Trakt scrobble ${action} failed:`, error.message);
      this.handleFailure(error, key, action);
    }
  }

  handleFailure(error, key, action) {
    // already scrobbled
    if (error.status === 409) {
      this.current = { key, action, sentAt: Date.now() };
      return;
    }

    // trakt doesn't know it, no point retrying
    if (error.status === 404 || error.status === 422) {
      this.resolved.set(key, null);
      return;
    }

    const backoff = Math.min(RETRY_BASE_MS * 2 ** this.failures, RETRY_MAX_MS);
    this.failures += 1;
    this.retryAt = Date.now() + Math.max(backoff, error.retryAfterMs || 0);
  }

  shouldSend(key, action) {
    if (!this.current) return true;
    if (this.current.key !== key) return true;
    // once something is marked watched, leave it alone until it changes
    if (this.current.action === 'stop') return false;
    if (this.current.action !== action) return true;
    return Date.now() - this.current.sentAt >= RESEND_AFTER_MS;
  }

  cleanup() {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = null;
  }
}

module.exports = TraktService;
