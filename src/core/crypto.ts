/**
 * Passphrase encryption for backup files: PBKDF2-SHA256 (600,000 rounds) derives
 * an AES-256-GCM key. The file says how it was made, so any future version (or a
 * short script) can open it with just the passphrase.
 */
export const ENC_APP = 'networth-tracker';
const ITERATIONS = 600_000;

export interface EncryptedFile {
  app: typeof ENC_APP;
  encrypted: 1;
  kdf: { name: 'PBKDF2'; hash: 'SHA-256'; iterations: number; salt: string };
  cipher: { name: 'AES-GCM'; iv: string };
  data: string;
}

export class WrongPassphrase extends Error {
  constructor() { super('That passphrase doesn\'t open this backup.'); }
}

const b64 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const isEncrypted = (raw: unknown): raw is EncryptedFile =>
  !!raw && typeof raw === 'object' && (raw as EncryptedFile).encrypted === 1 && typeof (raw as EncryptedFile).data === 'string';

const deriveKey = async (passphrase: string, salt: Uint8Array, iterations: number) => {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
};

// Deriving is deliberately slow; reuse one salt+key per passphrase while the app is open.
const cache = new Map<string, Promise<{ salt: Uint8Array; key: CryptoKey }>>();
const sessionKey = (passphrase: string) => {
  let k = cache.get(passphrase);
  if (!k) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    k = deriveKey(passphrase, salt, ITERATIONS).then((key) => ({ salt, key }));
    cache.clear();
    cache.set(passphrase, k);
  }
  return k;
};

export async function encryptText(text: string, passphrase: string): Promise<EncryptedFile> {
  const { salt, key } = await sessionKey(passphrase);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, new TextEncoder().encode(text)));
  return {
    app: ENC_APP, encrypted: 1,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: ITERATIONS, salt: b64(salt) },
    cipher: { name: 'AES-GCM', iv: b64(iv) },
    data: b64(ct),
  };
}

export async function decryptText(f: EncryptedFile, passphrase: string): Promise<string> {
  const key = await deriveKey(passphrase, unb64(f.kdf.salt), f.kdf.iterations);
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(f.cipher.iv) as BufferSource }, key, unb64(f.data) as BufferSource);
    return new TextDecoder().decode(pt);
  } catch {
    throw new WrongPassphrase();
  }
}
