const $ = (id) => document.getElementById(id);

function formatDuration(totalSeconds) {
  const value = Math.max(0, Math.round(Number(totalSeconds) || 0));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);

  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m`;
  return `${value}s`;
}

function formatDate(timestamp) {
  if (!timestamp) return '--';
  return new Date(timestamp).toLocaleDateString();
}

function tile(value, label) {
  const node = document.createElement('div');
  node.className = 'tile';

  const valueNode = document.createElement('div');
  valueNode.className = 'value';
  valueNode.textContent = value;

  const labelNode = document.createElement('div');
  labelNode.className = 'label';
  labelNode.textContent = label;

  node.append(valueNode, labelNode);
  return node;
}

function barRow(name, seconds, max) {
  const row = document.createElement('div');
  row.className = 'bar-row';

  const nameNode = document.createElement('div');
  nameNode.className = 'name';
  nameNode.textContent = name;
  nameNode.title = name;

  const track = document.createElement('div');
  track.className = 'bar-track';
  const fill = document.createElement('div');
  fill.className = 'bar-fill';
  fill.style.width = `${max > 0 ? Math.round((seconds / max) * 100) : 0}%`;
  track.appendChild(fill);

  const amount = document.createElement('div');
  amount.className = 'amount';
  amount.textContent = formatDuration(seconds);

  row.append(nameNode, track, amount);
  return row;
}

function section(title) {
  const heading = document.createElement('h2');
  heading.textContent = title;
  return heading;
}

function render(stats) {
  const content = $('content');
  content.textContent = '';

  if (!stats || !stats.totalSessions) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = 'Nothing watched yet. Play something and it will show up here.';
    content.appendChild(empty);
    return;
  }

  const tiles = document.createElement('div');
  tiles.className = 'tiles';
  tiles.append(
    tile(formatDuration(stats.totalSeconds), 'Total watched'),
    tile(String(stats.totalSessions), 'Sessions'),
    tile(String(stats.distinctShows), 'Titles'),
    tile(formatDuration(stats.averageSessionSeconds), 'Average session'),
    tile(String(stats.daysWatched), 'Days watched'),
    tile(String(stats.currentStreak), 'Day streak')
  );
  content.appendChild(tiles);

  if (stats.topShows.length) {
    content.appendChild(section('Most watched'));
    const max = stats.topShows[0].seconds;
    for (const show of stats.topShows) {
      content.appendChild(barRow(show.name, show.seconds, max));
    }
  }

  const busiest = Math.max(...stats.byWeekday.map((day) => day.seconds), 0);
  content.appendChild(section('By day of the week'));
  for (const day of stats.byWeekday) {
    content.appendChild(barRow(day.name, day.seconds, busiest));
  }

  content.appendChild(section('Details'));
  const details = document.createElement('div');
  details.className = 'tiles';
  details.append(
    tile(formatDate(stats.firstWatchedAt), 'First watched'),
    tile(formatDate(stats.lastWatchedAt), 'Last watched'),
    tile(
      stats.longestSession ? formatDuration(stats.longestSession.seconds) : '--',
      stats.longestSession ? `Longest: ${stats.longestSession.title}` : 'Longest session'
    )
  );
  content.appendChild(details);
}

async function load() {
  try {
    render(await window.statsAPI.getStats());
  } catch (error) {
    $('content').textContent = `Could not load stats: ${error.message}`;
  }
}

window.addEventListener('DOMContentLoaded', load);
