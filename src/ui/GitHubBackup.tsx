import { useState } from 'react';
import { formatDate, timeAgo } from '../core/dates';
import { checkRepo, listBackups, parseRepo, tokenExpiry, type RemoteBackup } from '../core/github';
import { backupToGitHub, hasRealData, restoreFromGitHub } from '../state/backup';
import { useStore } from '../state/store';
import { Sheet, Toggle, askChoice, askPassphrase, toast } from './common';
import { OFFLINE_MSG, deviceLabel, syncEnabled, syncNow, type SyncChoice, type SyncOutcome } from '../state/sync';

/** First sync on a device that already has its own, different data. */
export const askSyncChoice = () => askChoice<SyncChoice>(
  'Sync with your other devices',
  'GitHub already has data from another device, and this device has different data of its own. Which should be kept? Daily backups in the repository are kept either way.',
  [
    { value: 'remote', label: "Use GitHub's data", hint: 'Replaces what is on this device', primary: true },
    { value: 'merge', label: 'Combine both', hint: 'Keeps accounts from both; may create duplicates' },
    { value: 'local', label: "Keep this device's data", hint: 'Replaces the synced data on your other devices' },
  ],
);

const SYNC_TOAST: Partial<Record<SyncOutcome, string>> = {
  pulled: 'Synced: this device now has your latest data',
  merged: 'Synced: changes from both devices combined',
  pushed: 'Synced: your other devices will get these changes',
  'in-sync': 'Already in sync',
  waiting: 'Sync is waiting for your answer',
  offline: OFFLINE_MSG,
};

export function GitHubBackupCard() {
  const cfg = useStore((s) => s.settings.githubBackup);
  const setSettings = useStore((s) => s.setSettings);
  const [repoInput, setRepoInput] = useState(cfg ? `${cfg.owner}/${cfg.repo}` : '');
  const [token, setToken] = useState('');
  const [expires, setExpires] = useState(cfg?.tokenExpiresAt ?? '');
  const [busy, setBusy] = useState<null | 'connect' | 'backup' | 'list'>(null);
  const [error, setError] = useState('');
  const [showHelp, setShowHelp] = useState(!cfg);
  const [list, setList] = useState<RemoteBackup[] | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const connect = async () => {
    setError('');
    const parsed = parseRepo(repoInput);
    if (!parsed) { setError('Enter the repository as owner/name, e.g. jsmith/networth-backups.'); return; }
    const tok = token.trim() || cfg?.token || '';
    if (!tok) { setError('Paste your access token.'); return; }
    setBusy('connect');
    try {
      const r = await checkRepo({ ...parsed, token: tok });
      if (!r.private) { setError(`${r.fullName} is public. Use a private repository so your finances stay private.`); return; }
      if (!r.canWrite) { setError('This token can\'t write to the repository. Give it "Contents: Read and write".'); return; }
      // A new token gets the date typed with it; otherwise keep (or update) the stored one.
      setSettings({ githubBackup: { ...cfg, ...parsed, token: tok, enabled: true, tokenExpiresAt: expires || (token.trim() ? undefined : cfg?.tokenExpiresAt), lastError: undefined } });
      setToken('');
      setShowHelp(false);
      // Another device already syncs here: bring its data in (or merge) before anything else.
      const out = await syncNow({ manual: true }).catch((e) => { toast((e as Error).message); return 'off' as SyncOutcome; });
      if (out === 'pulled' || out === 'merged') { toast(SYNC_TOAST[out]!); await backupToGitHub().catch(() => {}); return; }
      if (out === 'waiting') return;
      const found = await listBackups(useStore.getState().settings.githubBackup!).catch(() => [] as RemoteBackup[]);
      // A new or reinstalled app has nothing yet: never upload that over a real backup. Offer to restore instead.
      if (!hasRealData()) {
        if (found.length) { toast('Connected. Choose a backup to restore'); setList(found); return; }
        toast('Connected. Backups start once you add an account');
        return;
      }
      await backupToGitHub(true);
      // The app already has data (e.g. a renewed token): back it up, but still offer to bring an older backup back.
      toast(cfg ? 'Saved. Backed up to GitHub' : 'Connected. First backup saved to GitHub',
        found.length ? { label: 'Restore…', run: () => { listBackups(useStore.getState().settings.githubBackup!).then(setList, (e) => toast((e as Error).message)); } } : undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const backupNow = async () => {
    setBusy('backup');
    if (!hasRealData()) { setBusy(null); toast('Nothing to back up yet. Restore a backup first, or add an account.'); return; }
    try { await syncNow({ manual: true }); await backupToGitHub(true); toast('Backed up to GitHub'); }
    catch (e) { toast((e as Error).message); }
    finally { setBusy(null); }
  };

  const openRestore = async () => {
    if (!cfg) return;
    setBusy('list');
    try { setList(await listBackups(cfg)); }
    catch (e) { toast((e as Error).message); }
    finally { setBusy(null); }
  };

  if (cfg) {
    return (
      <div className="card">
        <div className="toggle-row" style={{ borderTop: 0 }}>
          <div style={{ minWidth: 0 }}>
            <div>Automatic GitHub backup</div>
            <div className="muted" style={{ fontSize: 13, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis' }}>{cfg.owner}/{cfg.repo}</div>
          </div>
          <Toggle label="Automatic GitHub backup" on={cfg.enabled} onChange={(v) => setSettings({ githubBackup: { ...cfg, enabled: v } })} />
        </div>
        <div className="card-pad" style={{ paddingTop: 0 }}>
          {cfg.lastError
            ? <div className="banner err" style={{ marginBottom: 12 }}>{cfg.lastError}</div>
            : <p className="hint" style={{ margin: '0 2px 12px' }}>
                {cfg.enabled ? 'Saves automatically when you open the app and shortly after each change. ' : 'Paused. '}
                Last backup: <b>{timeAgo(cfg.lastBackupAt)}</b>.
              </p>}
          <SyncSection />
          <TokenExpiryLine expiresAt={cfg.tokenExpiresAt} onSet={(d) => { setExpires(d); setSettings({ githubBackup: { ...cfg, tokenExpiresAt: d || undefined } }); }} />
          <div className="btn-row">
            <button className="btn primary" onClick={backupNow} disabled={!!busy}>{busy === 'backup' ? 'Saving…' : 'Back up now'}</button>
            <button className="btn" onClick={openRestore} disabled={!!busy}>{busy === 'list' ? 'Loading…' : 'Restore…'}</button>
          </div>
          <details style={{ marginTop: 12 }}>
            <summary className="muted" style={{ fontSize: 14, cursor: 'pointer' }}>Change repository or token</summary>
            <div style={{ marginTop: 12 }}>
              <ConnectFields repoInput={repoInput} setRepoInput={setRepoInput} token={token} setToken={setToken} expires={expires} setExpires={setExpires} hasToken />
              {error && <p className="hint err">{error}</p>}
              <button className="btn block" onClick={connect} disabled={!!busy}>{busy === 'connect' ? 'Checking…' : 'Save changes'}</button>
              <button className="btn danger block" style={{ marginTop: 8 }}
                onClick={() => { if (confirmDisconnect) { setSettings({ githubBackup: undefined }); setRepoInput(''); toast('GitHub backup disconnected'); } else setConfirmDisconnect(true); }}>
                {confirmDisconnect ? 'Tap again to disconnect (backups in GitHub are kept)' : 'Disconnect'}
              </button>
            </div>
          </details>
        </div>
        {list && <RestoreSheet list={list} onClose={() => setList(null)} />}
      </div>
    );
  }

  return (
    <div className="card card-pad">
      <div style={{ fontWeight: 600, marginBottom: 6 }}>Automatic GitHub backup</div>
      <p className="hint" style={{ margin: '0 2px 12px' }}>
        Saves a dated backup to a <b>private</b> GitHub repository whenever your data changes, so you never have to remember.
      </p>
      <button className="link" style={{ fontSize: 14, marginBottom: 12 }} onClick={() => setShowHelp(!showHelp)}>{showHelp ? 'Hide setup steps' : 'Show setup steps'}</button>
      {showHelp && <SetupSteps />}
      <ConnectFields repoInput={repoInput} setRepoInput={setRepoInput} token={token} setToken={setToken} expires={expires} setExpires={setExpires} />
      {error && <p className="hint err">{error}</p>}
      <button className="btn primary block" onClick={connect} disabled={!!busy}>{busy === 'connect' ? 'Connecting…' : 'Connect'}</button>
    </div>
  );
}

function SyncSection() {
  const cfg = useStore((s) => s.settings.githubBackup)!;
  const setSettings = useStore((s) => s.setSettings);
  const [busy, setBusy] = useState(false);
  const on = cfg.sync !== false;
  const run = async () => {
    setBusy(true);
    try { const out = await syncNow({ manual: true }); toast(SYNC_TOAST[out] ?? 'Sync is off'); }
    catch (e) { toast((e as Error).message); }
    finally { setBusy(false); }
  };
  const toggle = async (v: boolean) => {
    setSettings({ githubBackup: { ...cfg, sync: v, syncError: undefined } });
    if (v) run();
  };
  return (
    <div className="sync-box">
      <div className="sync-row">
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 500 }}>Sync with other devices</div>
          <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>
            {!on ? 'Off. Changes here stay on this device until you turn it on.'
              : cfg.syncError === OFFLINE_MSG ? <>{OFFLINE_MSG}{cfg.lastSyncAt && <> Last synced {timeAgo(cfg.lastSyncAt)}.</>}</>
              : cfg.syncError ? <span className="err">{cfg.syncError}</span>
              : cfg.lastSyncAt ? <>This {deviceLabel()} synced <b>{timeAgo(cfg.lastSyncAt)}</b>.</>
              : 'Not synced yet.'}
          </div>
        </div>
        <Toggle label="Sync with other devices" on={on} onChange={toggle} />
      </div>
      {on && <button className="btn small block" style={{ marginTop: 10 }} onClick={run} disabled={busy || !syncEnabled(cfg)}>{busy ? 'Syncing…' : 'Sync now'}</button>}
      {on && <p className="hint" style={{ margin: '10px 2px 0' }}>Connect the app on your phone and computer to this same repository (each can have its own token): changes made on either appear on the other within about a minute. Works offline too: changes wait on the device and merge when it reconnects. If both devices changed the same value, the more recent edit wins.</p>}
    </div>
  );
}

function ConnectFields({ repoInput, setRepoInput, token, setToken, expires, setExpires, hasToken }: {
  repoInput: string; setRepoInput: (s: string) => void; token: string; setToken: (s: string) => void;
  expires: string; setExpires: (s: string) => void; hasToken?: boolean;
}) {
  return (
    <>
      <label className="field"><span className="lbl">Private repository</span>
        <input className="input" value={repoInput} onChange={(e) => setRepoInput(e.target.value)} placeholder="your-username/networth-backups" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
      </label>
      <label className="field"><span className="lbl">Access token</span>
        <input className="input" type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={hasToken ? 'Leave blank to keep the current token' : 'github_pat_…'} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
      </label>
      <label className="field"><span className="lbl">Token expires on</span>
        <input className="input" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
      </label>
      <p className="hint">GitHub shows the date when you create the token. The app reminds you two weeks before it stops working.</p>
    </>
  );
}

function SetupSteps() {
  return (
    <ol className="steps" style={{ marginBottom: 14 }}>
      <li>On github.com, tap <b>+</b> → <b>New repository</b>. Name it e.g. <code>networth-backups</code>, choose <b>Private</b>, and create it.</li>
      <li>Go to <a className="link" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">Settings → Developer settings → Fine-grained tokens → Generate new token</a>.</li>
      <li>Name it "Net Worth backup". Set an expiration (up to a year; the app tells you when it stops working).</li>
      <li>Under <b>Repository access</b>, choose <b>Only select repositories</b> and pick your backup repository.</li>
      <li>Under <b>Permissions → Repository permissions</b>, set <b>Contents</b> to <b>Read and write</b>.</li>
      <li>Generate the token, copy it, and paste it below with the repository name.</li>
    </ol>
  );
}

function RestoreSheet({ list, onClose }: { list: RemoteBackup[]; onClose: () => void }) {
  // Newest first: pre-pick the latest backup.
  const [picked, setPicked] = useState<RemoteBackup | null>(list[0] ?? null);
  const [busy, setBusy] = useState(false);
  const restore = async () => {
    if (!picked) return;
    setBusy(true);
    try { if (await restoreFromGitHub(picked.path, askPassphrase)) { toast(`Restored backup from ${formatDate(picked.date)}`); onClose(); } }
    catch (e) { toast((e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <Sheet title="Restore from GitHub" onClose={onClose}>
      {list.length === 0 && <p className="muted" style={{ textAlign: 'center' }}>No backups found in this repository yet.</p>}
      {list.length > 0 && (
        <>
          <p className="hint" style={{ margin: '0 4px 12px' }}>Restoring replaces everything in the app with the chosen backup.</p>
          <div className="card">
            {list.map((b, i) => (
              <button key={b.path} className="row" style={{ borderTop: i ? undefined : 0, background: picked?.path === b.path ? 'var(--card-2)' : undefined }} onClick={() => setPicked(b)}>
                <div className="main"><div className="title" style={{ fontSize: 15 }}>{formatDate(b.date)}</div></div>
                <div className="end"><div className="s">{(b.size / 1024).toFixed(0)} KB{picked?.path === b.path ? ' ✓' : ''}</div></div>
              </button>
            ))}
          </div>
          <button className="btn primary block" disabled={!picked || busy} onClick={restore}>
            {busy ? 'Restoring…' : picked ? `Restore ${formatDate(picked.date)}` : 'Choose a backup'}
          </button>
        </>
      )}
    </Sheet>
  );
}

/** Shows when the token expires, or asks for the date if it isn't known. */
function TokenExpiryLine({ expiresAt, onSet }: { expiresAt?: string; onSet: (d: string) => void }) {
  const [d, setD] = useState('');
  const e = tokenExpiry(expiresAt);
  if (e.state === 'unknown') {
    return (
      <div className="banner" style={{ flexDirection: 'column', gap: 8 }}>
        <div>When does your access token expire? Add the date and the app will remind you before backups stop. It's on github.com › Settings › Developer settings › Fine-grained tokens.</div>
        <div className="btn-row">
          <input className="input" type="date" value={d} onChange={(ev) => setD(ev.target.value)} aria-label="Token expiry date" />
          <button className="btn" disabled={!d} onClick={() => { onSet(d); toast('Expiry date saved'); }}>Save</button>
        </div>
      </div>
    );
  }
  return (
    <p className={`hint ${e.state !== 'ok' ? 'err' : ''}`} style={{ margin: '0 2px 12px' }}>
      Token {e.state === 'expired' ? 'expired' : 'expires'} {formatDate(e.date)}
      {e.state === 'expired' ? '. Make a new token and paste it under "Change repository or token".' : e.state === 'soon' ? ` (in ${e.days} day${e.days === 1 ? '' : 's'}). Make a new one and paste it under "Change repository or token".` : ` (in ${e.days} days).`}
      {' '}<button className="link" onClick={() => onSet('')}>Change date</button>
    </p>
  );
}

/** Home-screen warning when the GitHub token is about to expire or has expired. */
export function TokenExpiryBanner() {
  const cfg = useStore((s) => s.settings.githubBackup);
  if (!cfg?.enabled) return null;
  const e = tokenExpiry(cfg.tokenExpiresAt);
  if (e.state !== 'soon' && e.state !== 'expired') return null;
  return (
    <div className="banner due-banner">
      <div style={{ flex: 1 }}>
        <b>{e.state === 'expired' ? 'GitHub backups have stopped.' : `GitHub token expires in ${e.days} day${e.days === 1 ? '' : 's'}.`}</b>
        <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>Make a new fine-grained token on GitHub and paste it in Settings › Backup.</div>
      </div>
      <a className="btn small" href="#/settings">Settings</a>
    </div>
  );
}
