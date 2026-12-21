import { describe, expect, it } from 'vitest';
import { decryptText, encryptText, isEncrypted, WrongPassphrase } from './crypto';

describe('backup encryption', () => {
  it('round-trips and rejects a wrong passphrase', async () => {
    const text = JSON.stringify({ hello: 'Grüße €', n: [1, 2, 3] });
    const f = await encryptText(text, 'correct horse');
    expect(isEncrypted(f)).toBe(true);
    expect(JSON.stringify(f)).not.toContain('hello');
    expect(await decryptText(JSON.parse(JSON.stringify(f)), 'correct horse')).toBe(text);
    await expect(decryptText(f, 'wrong')).rejects.toBeInstanceOf(WrongPassphrase);
    const g = await encryptText(text, 'correct horse');
    expect(g.cipher.iv).not.toBe(f.cipher.iv);
  }, 20000);
});
