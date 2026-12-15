import { describe, expect, it } from 'vitest';
import { parseRelease } from './updater';

describe('parseRelease', () => {
  it('reads one of our GitHub releases', () => {
    const r = parseRelease({
      tag_name: 'build-7',
      body: 'Test build 7.\nChanges: Added the update button',
      published_at: '2026-12-15T20:00:00Z',
      assets: [{ name: 'Haven-1-build-7.apk', browser_download_url: 'https://example.com/a.apk', size: 5_500_000 }],
    });
    expect(r).toEqual({ number: 7, apkUrl: 'https://example.com/a.apk', apkBytes: 5_500_000, notes: 'Added the update button', date: '2026-12-15T20:00:00Z' });
  });
  it('ignores anything else', () => {
    expect(parseRelease({ tag_name: 'v1.0', assets: [] })).toBeNull();
    expect(parseRelease({ tag_name: 'build-3', assets: [{ name: 'notes.txt', browser_download_url: 'x' }] })).toBeNull();
    expect(parseRelease(null)).toBeNull();
  });
});
