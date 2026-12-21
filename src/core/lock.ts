/**
 * App lock with Face ID / Touch ID, using a passkey (WebAuthn) on this device.
 * There's no server, so this is a privacy screen: it keeps people who pick up
 * your phone out of the app. The data itself isn't encrypted by it.
 */
const b64url = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

export async function lockSupported(): Promise<boolean> {
  try {
    return !!window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch { return false; }
}

const explain = (e: unknown): Error => {
  const name = (e as DOMException)?.name;
  if (name === 'NotAllowedError') return new Error('Face ID was cancelled or not allowed.');
  if (name === 'InvalidStateError') return new Error('A lock passkey already exists on this device.');
  return new Error((e as Error)?.message || 'Face ID is not available.');
};

/** Create the passkey (asks for Face ID). Returns its id. */
export async function registerLock(): Promise<string> {
  try {
    const cred = await navigator.credentials.create({
      publicKey: {
        rp: { name: 'Net Worth' },
        user: { id: random(16) as BufferSource, name: 'Net Worth app lock', displayName: 'Net Worth app lock' },
        challenge: random(32) as BufferSource,
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
        timeout: 60000,
        attestation: 'none',
      },
    }) as PublicKeyCredential | null;
    if (!cred) throw new Error('No passkey was created.');
    return b64url(cred.rawId);
  } catch (e) { throw explain(e); }
}

/** Ask for Face ID with the lock passkey. Resolves true only if the user was verified. */
export async function verifyLock(credentialId: string): Promise<boolean> {
  try {
    const cred = await navigator.credentials.get({
      publicKey: {
        challenge: random(32) as BufferSource,
        allowCredentials: [{ type: 'public-key', id: fromB64url(credentialId) as BufferSource }],
        userVerification: 'required',
        timeout: 60000,
      },
    }) as PublicKeyCredential | null;
    if (!cred) return false;
    const auth = new Uint8Array((cred.response as AuthenticatorAssertionResponse).authenticatorData);
    return (auth[32] & 0x04) !== 0; // UV flag: Face ID / passcode actually checked
  } catch (e) { throw explain(e); }
}
