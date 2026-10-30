// Aggregates for the stats window. Kept separate from WatchHistoryService so
// the sums can be tested without Electron, and so a malformed entry in a long
// history cannot take the window down.

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function seconds(entry) {
  const value = Number(entry?.durationSeconds);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function startedAt(entry) {
  const raw = entry?.startTime ?? entry?.startTimestamp;
  const value = typeof raw === 'string' ? Date.parse(raw) : Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** Midnight local time for a timestamp, so sessions group by the day they started. */
function dayStart(timestamp) {
  const date = new Date(timestamp);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/**
 * Consecutive days with at least one session, counting back from the most
 * recent one. Watching last night and then nothing today still counts, since
 * the day is not over.
 */
function currentStreak(days, now) {
  if (!days.length) return 0;

  const today = dayStart(now);
  const newest = days[days.length - 1];
  if (today - newest > DAY_MS) return 0;

  let streak = 1;
  for (let i = days.length - 1; i > 0; i -= 1) {
    if (days[i] - days[i - 1] !== DAY_MS) break;
    streak += 1;
  }
  return streak;
}

function topBy(map, limit) {
  return [...map.entries()]
    .map(([name, value]) => ({ name, ...value }))
    .sort((a, b) => b.seconds - a.seconds || b.sessions - a.sessions)
    .slice(0, limit);
}

/**
 * @param {Array} history  watchHistory entries
 * @param {Object} options `now` for the streak, `topCount` for the show list
 */
function buildStats(history, { now = Date.now(), topCount = 10 } = {}) {
  const entries = Array.isArray(history) ? history.filter(Boolean) : [];

  const shows = new Map();
  const byWeekday = WEEKDAYS.map((name) => ({ name, seconds: 0, sessions: 0 }));
  const dayKeys = new Set();

  let totalSeconds = 0;
  let longest = null;
  let first = null;
  let last = null;
  let episodes = 0;

  for (const entry of entries) {
    const length = seconds(entry);
    const started = startedAt(entry);
    const title = String(entry.title || 'Unknown').trim() || 'Unknown';

    totalSeconds += length;
    if (entry.episode !== null && entry.episode !== undefined) episodes += 1;

    const show = shows.get(title) || { seconds: 0, sessions: 0 };
    show.seconds += length;
    show.sessions += 1;
    shows.set(title, show);

    if (!longest || length > longest.seconds) {
      longest = { title, seconds: length, startedAt: started };
    }

    if (started === null) continue;

    if (first === null || started < first) first = started;
    if (last === null || started > last) last = started;

    const slot = byWeekday[new Date(started).getDay()];
    slot.seconds += length;
    slot.sessions += 1;
    dayKeys.add(dayStart(started));
  }

  const days = [...dayKeys].sort((a, b) => a - b);

  return {
    totalSessions: entries.length,
    totalSeconds,
    totalHours: Math.round((totalSeconds / 3600) * 10) / 10,
    distinctShows: shows.size,
    episodesWithNumbers: episodes,
    averageSessionSeconds: entries.length ? Math.round(totalSeconds / entries.length) : 0,
    longestSession: longest,
    firstWatchedAt: first,
    lastWatchedAt: last,
    daysWatched: days.length,
    currentStreak: currentStreak(days, now),
    topShows: topBy(shows, topCount),
    byWeekday,
  };
}

/** "3h 25m", "25m", "40s" — whichever units actually carry information. */
function formatDuration(totalSeconds) {
  const value = Math.max(0, Math.round(Number(totalSeconds) || 0));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);

  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m`;
  return `${value}s`;
}

module.exports = { buildStats, formatDuration, WEEKDAYS };
