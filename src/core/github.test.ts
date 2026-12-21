import { describe, expect, it } from 'vitest';
import { contentHash, parseRepo, toBase64 } from './github';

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
