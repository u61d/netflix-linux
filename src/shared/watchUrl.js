// /watch/81234567 identifies the video; query params come and go
function watchId(url) {
  try {
    const match = /^\/watch\/(\d+)/.exec(new URL(url).pathname);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

function isWatchUrl(url) {
  return watchId(url) !== null;
}

// trackId/tctx belong to this session, not to whoever clicks the link
function publicWatchUrl(url) {
  try {
    if (!['www.netflix.com', 'netflix.com'].includes(new URL(url).hostname)) return null;
  } catch {
    return null;
  }
  const id = watchId(url);
  return id ? `https://www.netflix.com/watch/${id}` : null;
}

module.exports = { watchId, isWatchUrl, publicWatchUrl };
