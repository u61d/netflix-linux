const { buildStats, formatDuration, WEEKDAYS } = require('../../../src/shared/watchStats');

// 2026-10-26 is a Monday, which keeps the weekday assertions readable
const MONDAY = new Date('2026-10-26T20:00:00').getTime();
const DAY = 24 * 60 * 60 * 1000;

const session = (overrides = {}) => ({
  title: 'The Mentalist',
  episode: 1,
  startTime: MONDAY,
  durationSeconds: 1800,
  ...overrides,
});

describe('watchStats', () => {
  describe('buildStats', () => {
    it('copes with no history at all', () => {
      expect(buildStats([])).toMatchObject({
        totalSessions: 0,
        totalSeconds: 0,
        distinctShows: 0,
        currentStreak: 0,
        topShows: [],
        longestSession: null,
        firstWatchedAt: null,
      });
    });

    it('copes with junk instead of an array', () => {
      for (const input of [null, undefined, 'nope', 42, {}]) {
        expect(buildStats(input).totalSessions).toBe(0);
      }
    });

    it('adds up time and sessions', () => {
      const stats = buildStats([
        session({ durationSeconds: 1800 }),
        session({ durationSeconds: 3600 }),
      ]);

      expect(stats.totalSessions).toBe(2);
      expect(stats.totalSeconds).toBe(5400);
      expect(stats.totalHours).toBe(1.5);
      expect(stats.averageSessionSeconds).toBe(2700);
    });

    it('groups by title and ranks by time watched', () => {
      const stats = buildStats([
        session({ title: 'Lupin', durationSeconds: 600 }),
        session({ title: 'Dark', durationSeconds: 3600 }),
        session({ title: 'Lupin', durationSeconds: 600 }),
      ]);

      expect(stats.distinctShows).toBe(2);
      expect(stats.topShows[0]).toMatchObject({ name: 'Dark', seconds: 3600, sessions: 1 });
      expect(stats.topShows[1]).toMatchObject({ name: 'Lupin', seconds: 1200, sessions: 2 });
    });

    it('honours topCount', () => {
      const history = ['a', 'b', 'c', 'd'].map((title, i) =>
        session({ title, durationSeconds: 100 * (i + 1) })
      );

      expect(buildStats(history, { topCount: 2 }).topShows).toHaveLength(2);
    });

    it('buckets by weekday', () => {
      const stats = buildStats([
        session({ startTime: MONDAY, durationSeconds: 600 }),
        session({ startTime: MONDAY + DAY, durationSeconds: 1200 }),
      ]);

      const byName = Object.fromEntries(stats.byWeekday.map((d) => [d.name, d.seconds]));
      expect(byName.Monday).toBe(600);
      expect(byName.Tuesday).toBe(1200);
      expect(stats.byWeekday).toHaveLength(7);
      expect(stats.byWeekday.map((d) => d.name)).toEqual(WEEKDAYS);
    });

    it('finds the longest single session', () => {
      const stats = buildStats([
        session({ title: 'Short', durationSeconds: 60 }),
        session({ title: 'Long', durationSeconds: 7200 }),
      ]);

      expect(stats.longestSession).toMatchObject({ title: 'Long', seconds: 7200 });
    });

    it('reports first and last watched', () => {
      const stats = buildStats([
        session({ startTime: MONDAY + 2 * DAY }),
        session({ startTime: MONDAY }),
      ]);

      expect(stats.firstWatchedAt).toBe(MONDAY);
      expect(stats.lastWatchedAt).toBe(MONDAY + 2 * DAY);
    });

    it('counts only entries that carry an episode number', () => {
      const stats = buildStats([
        session({ episode: 3 }),
        session({ episode: null }),
        session({ episode: undefined }),
      ]);

      expect(stats.episodesWithNumbers).toBe(1);
    });

    describe('streak', () => {
      it('counts consecutive days back from the most recent', () => {
        const history = [0, 1, 2].map((offset) => session({ startTime: MONDAY + offset * DAY }));

        expect(buildStats(history, { now: MONDAY + 2 * DAY }).currentStreak).toBe(3);
      });

      it('still counts when today has no session yet', () => {
        const history = [0, 1].map((offset) => session({ startTime: MONDAY + offset * DAY }));

        expect(buildStats(history, { now: MONDAY + 2 * DAY + 3600000 }).currentStreak).toBe(2);
      });

      it('breaks on a gap', () => {
        const history = [session({ startTime: MONDAY }), session({ startTime: MONDAY + 3 * DAY })];

        expect(buildStats(history, { now: MONDAY + 3 * DAY }).currentStreak).toBe(1);
      });

      it('is zero once the trail goes cold', () => {
        expect(buildStats([session()], { now: MONDAY + 10 * DAY }).currentStreak).toBe(0);
      });

      it('counts several sessions on one day once', () => {
        const history = [session(), session(), session()];

        const stats = buildStats(history, { now: MONDAY });
        expect(stats.currentStreak).toBe(1);
        expect(stats.daysWatched).toBe(1);
      });
    });

    describe('malformed entries', () => {
      it('skips nulls in the list', () => {
        expect(buildStats([session(), null, undefined]).totalSessions).toBe(1);
      });

      it('treats a missing or negative duration as zero', () => {
        const stats = buildStats([
          session({ durationSeconds: undefined }),
          session({ durationSeconds: -500 }),
          session({ durationSeconds: 'abc' }),
        ]);

        expect(stats.totalSeconds).toBe(0);
      });

      it('accepts an ISO start time as well as a number', () => {
        const stats = buildStats([session({ startTime: '2026-10-26T20:00:00' })]);
        expect(stats.firstWatchedAt).toBe(MONDAY);
      });

      it('still counts a session with no usable start time', () => {
        const stats = buildStats([session({ startTime: null, startTimestamp: null })]);

        expect(stats.totalSessions).toBe(1);
        expect(stats.totalSeconds).toBe(1800);
        expect(stats.daysWatched).toBe(0);
        expect(stats.firstWatchedAt).toBeNull();
      });

      it('files an untitled entry under Unknown', () => {
        expect(buildStats([session({ title: '  ' })]).topShows[0].name).toBe('Unknown');
      });
    });
  });

  describe('formatDuration', () => {
    it.each([
      [0, '0s'],
      [45, '45s'],
      [60, '1m'],
      [1500, '25m'],
      [3600, '1h 0m'],
      [12345, '3h 25m'],
    ])('formats %i seconds as %s', (seconds, expected) => {
      expect(formatDuration(seconds)).toBe(expected);
    });

    it('does not go negative on junk', () => {
      expect(formatDuration(-5)).toBe('0s');
      expect(formatDuration('nope')).toBe('0s');
      expect(formatDuration(null)).toBe('0s');
    });
  });
});
