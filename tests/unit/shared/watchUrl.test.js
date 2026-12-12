const { watchId, isWatchUrl, publicWatchUrl } = require('../../../src/shared/watchUrl');

describe('watchUrl', () => {
  it('reads the id and ignores the query string', () => {
    expect(watchId('https://www.netflix.com/watch/81234567?trackId=1&tctx=0')).toBe('81234567');
    expect(isWatchUrl('https://www.netflix.com/watch/81234567')).toBe(true);
  });

  it('is null off a watch page', () => {
    expect(watchId('https://www.netflix.com/browse')).toBeNull();
    expect(isWatchUrl('https://www.netflix.com/title/81234567')).toBe(false);
    expect(isWatchUrl(undefined)).toBe(false);
  });

  it('builds a shareable link without the session params', () => {
    expect(publicWatchUrl('https://netflix.com/watch/42?trackId=9')).toBe(
      'https://www.netflix.com/watch/42'
    );
  });

  it('refuses other hosts', () => {
    expect(publicWatchUrl('https://netflix.com.evil.example/watch/1')).toBeNull();
    expect(publicWatchUrl('garbage')).toBeNull();
  });
});
