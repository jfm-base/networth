import { useCallback, useEffect, useRef, useState } from 'react';
import { lockSupported, registerLock, verifyLock } from '../core/lock';
import { useStore } from '../state/store';
import { Seg, Toggle, toast } from './common';

/**
 * Whether the app should show the lock screen: on launch, and after it has been
 * in the background longer than the chosen time.
 */
export function useAppLock(hydrated: boolean) {
  const lock = useStore((s) => s.settings.lock);
  const [locked, setLocked] = useState(true);
  const hiddenAt = useRef<number | null>(null);

  useEffect(() => {
    if (!hydrated) return; // settings not loaded yet: stay locked
    if (!lock) { setLocked(false); document.body.classList.remove('veiled'); return; }
    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt.current = Date.now();
        // Hide amounts in the app switcher preview.
        document.body.classList.add('veiled');
      } else {
        const away = hiddenAt.current ? Date.now() - hiddenAt.current : 0;
        if (away >= lock.afterMinutes * 60000) setLocked(true);
        else document.body.classList.remove('veiled');
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [lock, hydrated]);

  const unlock = useCallback(() => { setLocked(false); document.body.classList.remove('veiled'); }, []);
  return { locked: hydrated && !!lock && locked, unlock };
}

export function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const credentialId = useStore((s) => s.settings.lock?.credentialId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [help, setHelp] = useState(false);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const tried = useRef(false);

  const attempt = useCallback(async () => {
    if (!credentialId) return onUnlock();
    setBusy(true); setError('');
    try {
      if (await verifyLock(credentialId)) onUnlock();
      else setError('Face ID didn\'t confirm it was you.');
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  }, [credentialId, onUnlock]);

  // Try right away; iPhone may need a tap first, which the button covers.
  useEffect(() => {
    if (tried.current || document.visibilityState !== 'visible') return;
    tried.current = true;
    attempt();
  }, [attempt]);

  return (
    <div className="lock-screen">
      <img src="icon-192.png" alt="" width={72} height={72} style={{ borderRadius: 18 }} />
      <h1>Net Worth is locked</h1>
      <button className="btn primary" style={{ minWidth: 220 }} onClick={attempt} disabled={busy}>{busy ? 'Waiting for Face ID…' : 'Unlock with Face ID'}</button>
      {error && <p className="hint err" style={{ textAlign: 'center' }}>{error}</p>}
      <button className="link" style={{ marginTop: 18, fontSize: 14 }} onClick={() => setHelp(!help)}>Can't unlock?</button>
      {help && (
        <div className="card card-pad" style={{ maxWidth: 360, marginTop: 12 }}>
          <p className="hint" style={{ margin: '0 0 12px' }}>If Face ID fails, your iPhone offers its passcode instead. The lock uses a passkey named "Net Worth app lock" in Settings › Passwords; if it was deleted, the app can't be unlocked.</p>
          <p className="hint" style={{ margin: '0 0 12px' }}>As a last resort, erase the app's data on this phone. That removes your accounts, GitHub token and keys from this device; you can then reconnect GitHub and restore your latest backup.</p>
          <button className="btn danger block" onClick={() => { if (confirmWipe) { useStore.getState().wipeDevice(); onUnlock(); toast('App data erased'); } else setConfirmWipe(true); }}>
            {confirmWipe ? 'Tap again to erase this device' : 'Erase app data on this phone'}
          </button>
        </div>
      )}
    </div>
  );
}

/** Settings rows: turn the lock on/off and choose when it locks. */
export function LockSettings() {
  const lock = useStore((s) => s.settings.lock);
  const setSettings = useStore((s) => s.setSettings);
  const [supported, setSupported] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { lockSupported().then(setSupported); }, []);

  const toggle = async (on: boolean) => {
    setBusy(true);
    try {
      if (on) {
        const id = await registerLock();
        setSettings({ lock: { credentialId: id, afterMinutes: 1 } });
        toast('Face ID lock is on');
      } else if (lock) {
        if (!(await verifyLock(lock.credentialId))) throw new Error('Face ID didn\'t confirm it was you.');
        setSettings({ lock: undefined });
        toast('Face ID lock is off');
      }
    } catch (e) {
      toast((e as Error).message);
    } finally { setBusy(false); }
  };

  return (
    <>
      <div className="toggle-row">
        <div><div>Lock with Face ID</div>
          <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>
            {supported === false ? 'Needs Face ID or Touch ID, in the Home Screen app.' : 'Ask for Face ID when opening the app'}
          </div>
        </div>
        <Toggle label="Lock with Face ID" on={!!lock} onChange={(v) => !busy && supported !== false && toggle(v)} />
      </div>
      {lock && (
        <div className="card-pad" style={{ paddingTop: 4 }}>
          <div className="lbl muted" style={{ fontSize: 13, margin: '0 2px 8px' }}>Lock after leaving the app for</div>
          <Seg value={String(lock.afterMinutes)} onChange={(v) => setSettings({ lock: { ...lock, afterMinutes: Number(v) } })}
            options={[{ value: '0', label: 'Immediately' }, { value: '1', label: '1 min' }, { value: '5', label: '5 min' }, { value: '15', label: '15 min' }]} />
          <p className="hint" style={{ margin: '10px 2px 0' }}>This keeps others out of the app on your phone. Your data and backups are protected separately (backup encryption, under Backup).</p>
        </div>
      )}
    </>
  );
}
