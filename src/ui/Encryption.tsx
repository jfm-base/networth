import { useState } from 'react';
import { backupToGitHub } from '../state/backup';
import { useStore } from '../state/store';
import { Sheet, toast } from './common';

/** Turn on / change / turn off passphrase encryption for backups. */
export function EncryptionCard() {
  const on = useStore((s) => !!s.settings.backupPassphrase);
  const hasGitHub = useStore((s) => !!s.settings.githubBackup?.enabled);
  const [sheet, setSheet] = useState<null | 'set' | 'off'>(null);
  return (
    <div className="card card-pad">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
        <div style={{ fontWeight: 600, flex: 1 }}>Encrypt backups</div>
        <span className={`pill-tag ${on ? 'on' : ''}`}>{on ? 'On' : 'Off'}</span>
      </div>
      <p className="hint" style={{ margin: '0 2px 12px' }}>
        {on
          ? <>GitHub backups and exported files are encrypted with your passphrase (AES-256). Without it they can't be opened, by anyone, including you, so keep it in your Passwords app.</>
          : <>Protect your backups with a passphrase, so the files in GitHub or iCloud Drive are unreadable without it. The data on this phone isn't affected.</>}
      </p>
      {on ? (
        <div className="btn-row">
          <button className="btn" onClick={() => setSheet('set')}>Change passphrase</button>
          <button className="btn" onClick={() => setSheet('off')}>Turn off</button>
        </div>
      ) : (
        <button className="btn block" onClick={() => setSheet('set')}>Set a passphrase</button>
      )}
      {sheet === 'set' && <SetPassphrase change={on} hasGitHub={hasGitHub} onClose={() => setSheet(null)} />}
      {sheet === 'off' && (
        <Sheet title="Turn off encryption" onClose={() => setSheet(null)}>
          <p className="hint" style={{ margin: '0 4px 14px' }}>New backups will be saved unencrypted. Backups already encrypted stay encrypted and still need the passphrase to restore.</p>
          <button className="btn danger block" onClick={() => {
            useStore.getState().setSettings({ backupPassphrase: undefined });
            if (hasGitHub) backupToGitHub(true).catch(() => {});
            toast('Encryption turned off'); setSheet(null);
          }}>Turn off encryption</button>
        </Sheet>
      )}
    </div>
  );
}

function SetPassphrase({ change, hasGitHub, onClose }: { change: boolean; hasGitHub: boolean; onClose: () => void }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const tooShort = a.length > 0 && a.length < 10;
  const mismatch = b.length > 0 && a !== b;
  const ok = a.length >= 10 && a === b && ack;
  const save = async () => {
    if (!ok) return;
    setBusy(true);
    useStore.getState().setSettings({ backupPassphrase: a });
    try {
      if (hasGitHub) await backupToGitHub(true);
      toast(hasGitHub ? 'Encrypted backup saved to GitHub' : 'Backups will be encrypted');
      onClose();
    } catch (e) {
      toast(`Passphrase saved, but the backup failed: ${(e as Error).message}`);
      onClose();
    } finally { setBusy(false); }
  };
  return (
    <Sheet title={change ? 'Change passphrase' : 'Encrypt backups'} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <input type="text" name="username" autoComplete="username" value="Net Worth backups" readOnly hidden />
        <label className="field"><span className="lbl">New passphrase</span>
          <input className="input" type="password" autoComplete="new-password" value={a} onChange={(e) => setA(e.target.value)} />
        </label>
        {tooShort && <p className="hint err">Use at least 10 characters. A few random words works well.</p>}
        <label className="field"><span className="lbl">Repeat passphrase</span>
          <input className="input" type="password" autoComplete="new-password" value={b} onChange={(e) => setB(e.target.value)} />
        </label>
        {mismatch && <p className="hint err">The passphrases don't match.</p>}
        <label className="check-row">
          <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
          <span>I've saved this passphrase somewhere safe. If it's lost, encrypted backups can't be recovered.</span>
        </label>
        {change && <p className="hint">Earlier backups keep the old passphrase. New ones use this one.</p>}
        {!change && hasGitHub && <p className="hint">Today's backup is re-saved encrypted right away. Earlier days' files, and old versions in the repository's history, stay unencrypted.</p>}
        <button className="btn primary block" disabled={!ok || busy}>{busy ? 'Encrypting…' : 'Save passphrase'}</button>
      </form>
    </Sheet>
  );
}
