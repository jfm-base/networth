import { useRef, useState } from 'react';
import { formatDate, today, timeAgo } from '../core/dates';
import { backupText, openBackupText } from '../state/backup';
import { fetchQuote } from '../core/prices';
import { hasSample } from '../core/sample';
import { useData, useStore } from '../state/store';
import { Seg, Toggle, askPassphrase, shareOrDownload, toast } from './common';
import { EncryptionCard } from './Encryption';
import { LockSettings } from './Lock';
import { RemindersCard } from './Reminders';
import { SpreadsheetCard } from './Spreadsheet';
import { CurrencySettings } from './CurrencySettings';
import { GitHubBackupCard } from './GitHubBackup';

export function SettingsScreen() {
  const data = useData();
  const { setSettings, importBackup, loadSample, clearSample, resetAll } = useStore.getState();
  const [key, setKey] = useState(data.settings.finnhubKey ?? '');
  const [testing, setTesting] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone;

  const saveKey = async () => {
    const k = key.trim();
    if (!k) { setSettings({ finnhubKey: undefined }); toast('API key removed'); return; }
    setTesting(true);
    const q = await fetchQuote('AAPL', k);
    setTesting(false);
    if (q.error === 'Invalid API key') { toast('That key was rejected by Finnhub'); return; }
    setSettings({ finnhubKey: k });
    toast(q.price ? 'Key saved and working' : `Key saved (test quote failed: ${q.error})`);
  };

  const exportJSON = async () => {
    const ok = await shareOrDownload(`networth-backup-${today()}${data.settings.backupPassphrase ? '-encrypted' : ''}.json`, await backupText(data), 'application/json');
    if (ok) { setSettings({ lastBackupAt: new Date().toISOString() }); toast('Backup exported'); }
  };

  const onImport = async (f: File | undefined) => {
    if (!f) return;
    try {
      const parsed = await openBackupText(await f.text(), askPassphrase);
      if (parsed === null) return;
      importBackup(parsed);
      toast('Backup restored');
    } catch (e) {
      toast((e as Error).message || 'Could not read that file');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const snapCount = Object.values(data.snapshots).reduce((s, l) => s + l.length, 0);
  const backupAge = data.settings.lastBackupAt ? (Date.now() - new Date(data.settings.lastBackupAt).getTime()) / 86400000 : Infinity;

  return (
    <>
      <div className="section-title">Appearance</div>
      <div className="card card-pad">
        <Seg value={data.settings.theme ?? 'system'} onChange={(theme) => setSettings({ theme })}
          options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
        <p className="hint" style={{ margin: '10px 4px 0' }}>System follows your iPhone's light or dark mode.</p>
      </div>

      <div className="section-title">Currency</div>
      <CurrencySettings />

      <div className="section-title">Reminders</div>
      <RemindersCard />

      <div className="section-title">Prices</div>
      <div className="card card-pad">
        <label className="field" style={{ marginBottom: 10 }}><span className="lbl">Finnhub API key</span>
          <input className="input" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Paste your free key" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        </label>
        <p className="hint" style={{ margin: '0 4px 12px' }}>
          Used to refresh ticker prices for stocks and ETFs. Get a free key at <a className="link" href="https://finnhub.io/register" target="_blank" rel="noreferrer">finnhub.io</a>. It stays on this device and is never included in backups.
        </p>
        <button className="btn primary block" onClick={saveKey} disabled={testing}>{testing ? 'Checking…' : 'Save key'}</button>
        {data.settings.lastPriceRefresh && <p className="hint" style={{ margin: '10px 4px 0' }}>Last refresh: {timeAgo(data.settings.lastPriceRefresh)}. Prices refresh automatically when you open the app.</p>}
      </div>

      <div className="section-title">Backup</div>
      <GitHubBackupCard />
      <EncryptionCard />
      <div className="card card-pad">
        {backupAge > 30 && !data.settings.githubBackup?.enabled && (
          <div className="banner" style={{ background: 'color-mix(in srgb, var(--c-alternatives) 18%, var(--card))' }}>
            {data.settings.lastBackupAt ? `Last backup was ${timeAgo(data.settings.lastBackupAt)}.` : 'You haven\'t made a backup yet.'} Your data lives only on this phone; save a backup to Files or iCloud Drive regularly.
          </div>
        )}
        <p className="hint" style={{ margin: '0 4px 12px' }}>{data.accounts.length} accounts · {data.holdings.length} holdings · {snapCount} history entries
          {data.settings.lastBackupAt && <> · last backup {formatDate(data.settings.lastBackupAt.slice(0, 10))}</>}</p>
        <div className="btn-row" style={{ marginBottom: 10 }}>
          <button className="btn" onClick={exportJSON}>Export file</button>
          <button className="btn" onClick={() => fileRef.current?.click()}>Restore</button>
        </div>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => onImport(e.target.files?.[0])} />
        <p className="hint" style={{ margin: '10px 4px 0' }}>Restoring replaces everything in the app with the backup's contents.</p>
      </div>

      <div className="section-title">Spreadsheet</div>
      <SpreadsheetCard />

      <div className="section-title">Privacy &amp; display</div>
      <div className="card">
        <div className="toggle-row" style={{ borderTop: 0 }}>
          <div><div>Hide amounts</div><div className="muted" style={{ fontSize: 13, marginTop: 2 }}>Blur amounts when others can see your screen</div></div>
          <Toggle label="Hide amounts" on={!!data.settings.hideAmounts} onChange={(v) => setSettings({ hideAmounts: v })} />
        </div>
        <LockSettings />
      </div>

      {!standalone && (
        <>
          <div className="section-title">Install on iPhone</div>
          <div className="card card-pad">
            <ol className="steps">
              <li>Open this page in <b>Safari</b>.</li>
              <li>Tap the <b>Share</b> button, then <b>Add to Home Screen</b>.</li>
              <li>Open <b>Net Worth</b> from your Home Screen. It runs full-screen and works offline.</li>
            </ol>
            <p className="hint" style={{ margin: '10px 4px 0' }}>The Home Screen app keeps its own data, separate from Safari. Set it up there, or move data over with Export/Restore.</p>
          </div>
        </>
      )}

      <div className="section-title">Data</div>
      <div className="card card-pad">
        {hasSample(data)
          ? <button className="btn block" onClick={() => { clearSample(); toast('Sample data removed'); }}>Remove sample data</button>
          : <button className="btn block" onClick={() => { loadSample(); toast('Sample data added'); }}>Add sample data</button>}
        <button className="btn danger block" style={{ marginTop: 10 }}
          onClick={() => { if (confirmReset) { resetAll(); setConfirmReset(false); toast('All data erased'); } else setConfirmReset(true); }}>
          {confirmReset ? (data.settings.githubBackup?.sync !== false && data.settings.githubBackup?.enabled ? 'Tap again to erase this device (sync turns off; GitHub keeps your data)' : 'Tap again to erase everything') : 'Erase all data'}
        </button>
      </div>
      <p className="hint app-version" style={{ textAlign: 'center', margin: '18px 0' }}>
        Net Worth {__APP_VERSION__}{__APP_COMMIT__ && <> · build {__APP_COMMIT__}</>}<br />
        Released {new Date(__APP_BUILT__).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
      </p>
    </>
  );
}
