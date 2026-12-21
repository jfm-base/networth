import { describe, expect, it } from 'vitest';
import { contentHash, parseRepo, toBase64, tokenExpiry } from './github';

describe('github helpers', () => {
  it('parses repository names in several forms', () => {
    expect(parseRepo('jsmith/networth-backups')).toEqual({ owner: 'jsmith', repo: 'networth-backups' });
    expect(parseRepo('https://github.com/jsmith/nw.backup.git')).toEqual({ owner: 'jsmith', repo: 'nw.backup' });
    expect(parseRepo('github.com/a-b/c_d/')).toEqual({ owner: 'a-b', repo: 'c_d' });
    expect(parseRepo('nonsense')).toBeNull();
  });
  it('base64-encodes UTF-8 text', () => {
    const s = 'Café ’ — $1,000';
    expect(new TextDecoder().decode(Uint8Array.from(atob(toBase64(s)), (c) => c.charCodeAt(0)))).toBe(s);
  });
  it('hash changes with content and is stable', () => {
    expect(contentHash('abc')).toBe(contentHash('abc'));
    expect(contentHash('abc')).not.toBe(contentHash('abd'));
  });
});

describe('token expiry', () => {
  const now = Date.parse('2026-12-21T12:00:00Z');
  it('classifies', () => {
    expect(tokenExpiry(undefined, now)).toEqual({ state: 'unknown' });
    expect(tokenExpiry('2027-06-01', now)).toMatchObject({ state: 'ok' });
    expect(tokenExpiry('2027-01-02', now)).toMatchObject({ state: 'soon', days: 12 });
    expect(tokenExpiry('2026-12-21', now)).toMatchObject({ state: 'expired' });
  });
});
