import { del, get, set } from 'idb-keyval';
import { GitHubError, VersionConflict, readVersioned, writeVersioned } from '../core/github';
import { APP_ID, SCHEMA_VERSION, migrate } from '../core/io';
import { encryptText } from '../core/crypto';
import { applyShared, hasRealShared, merge3, noteChanges, recordHashes, sharedHash, sharedOf, type ChangeLog, type SharedData, type Stamps } from '../core/sync';
import type { GitHubBackupConfig } from '../core/types';
import { markBackedUp, openBackupText } from './backup';
import { selectData, useStore } from './store';

/**
 * Keeps several devices in step through sync/data.json in the backup repository.
 * Writes use GitHub's compare-and-swap (the file's sha), so two devices can never
 * overwrite each other: the loser re-reads, merges and tries again.
 */

export const SYNC_PATH = 'sync/data.json';
const BASE_KEY = 'networth-sync-base';
const LOG_KEY = 'networth-sync-log';

interface Base { repo: string; sha: string; hash: string; data: SharedData; stamps?: Stamps }

/**
 * Edit times of this device's records. Kept up to date while the app is open, online or
 * not, so after a flight a newer edit on another device still beats an older one made here.
 */
let logChain: Promise<ChangeLog> = Promise.resolve({ hashes: {}, stamps: {} });
const updateLog = (fn: (prev: ChangeLog | null) => ChangeLog) => {
  logChain = logChain.catch(() => null).then(async () => {
    const prev = (await get<ChangeLog>(LOG_KEY).catch(() => undefined)) ?? null;
    const next = fn(prev);
    await set(LOG_KEY, next).catch(() => {});
    return next;
  });
  return logChain;
};
/** Record which records changed here, and when. */
export const noteLocalChanges = () => updateLog((prev) => noteChanges(prev, sharedOf(selectData(useStore.getState()))));
const setLog = (data: SharedData, stamps: Stamps) => updateLog(() => ({ hashes: recordHashes(data), stamps }));

/** No connection: changes stay on this device and go out once it reconnects. */
export const OFFLINE_MSG = "You're offline. Changes are kept on this device and sync when you reconnect.";
const isOffline = (e: unknown) => (typeof navigator !== 'undefined' && navigator.onLine === false) || (e instanceof GitHubError && e.status === undefined && /reach GitHub/.test(e.message));

export type SyncOutcome = 'off' | 'in-sync' | 'pushed' | 'pulled' | 'merged' | 'waiting' | 'offline';
export type SyncChoice = 'remote' | 'merge' | 'local';

export interface SyncUI {
  askPassphrase(wrong: boolean): Promise<string | null>;
  /** This device and GitHub both have different data and have never synced: which to keep? */
  askChoice(): Promise<SyncChoice | null>;
}

let ui: SyncUI = { askPassphrase: async () => null, askChoice: async () => null };
/** Set by the app shell so background syncs can ask for a passphrase or a choice. */
export const setSyncUI = (u: SyncUI) => { ui = u; };

class Waiting extends Error {}

export const syncEnabled = (cfg?: GitHubBackupConfig) => !!cfg?.enabled && !!cfg.token && cfg.sync !== false;

let inFlight: Promise<SyncOutcome> | null = null;
/** A passphrase or choice was cancelled: no automatic retries until a manual sync. */
let waiting = false;

export const deviceLabel = () => {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows PC';
  if (/Linux/.test(ua)) return 'Linux PC';
  return 'another device';
};

const patch = (p: Partial<GitHubBackupConfig>) => {
  const cur = useStore.getState().settings.githubBackup;
  if (cur) useStore.getState().setSettings({ githubBackup: { ...cur, ...p } });
};

export const clearSyncBase = () => Promise.all([del(BASE_KEY), del(LOG_KEY)]).catch(() => {});

/** Pull other devices' changes and push this one's. Safe to call often; concurrent calls share one run. */
export function syncNow(opts: { manual?: boolean } = {}): Promise<SyncOutcome> {
  if (inFlight) return inFlight;
  if (opts.manual) waiting = false;
  if (waiting) return Promise.resolve('waiting');
  inFlight = run().finally(() => { inFlight = null; });
  return inFlight;
}

async function run(): Promise<SyncOutcome> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const cfg = useStore.getState().settings.githubBackup;
    if (!syncEnabled(cfg)) return 'off';
    await noteLocalChanges();
    if (navigator.onLine === false) { patch({ syncError: OFFLINE_MSG }); return 'offline'; }
    try {
      const out = await once(cfg!);
      patch({ lastSyncAt: new Date().toISOString(), syncError: undefined });
      return out;
    } catch (e) {
      if (e instanceof VersionConflict) continue; // another device wrote first: read again and merge
      if (e instanceof Waiting) { waiting = true; patch({ syncError: e.message }); return 'waiting'; }
      if (isOffline(e)) { patch({ syncError: OFFLINE_MSG }); return 'offline'; }
      patch({ syncError: (e as Error).message });
      throw e;
    }
  }
  const msg = 'Another device kept saving at the same time. Sync will try again shortly.';
  patch({ syncError: msg });
  throw new GitHubError(msg);
}

async function once(cfg: GitHubBackupConfig): Promise<SyncOutcome> {
  const repo = `${cfg.owner}/${cfg.repo}`.toLowerCase();
  let base = (await get<Base>(BASE_KEY).catch(() => undefined)) ?? null;
  if (base && base.repo !== repo) base = null;

  const local = sharedOf(selectData(useStore.getState()));
  const lh = sharedHash(local);
  const ls = (await noteLocalChanges()).stamps;
  const remoteFile = await readVersioned(cfg, SYNC_PATH);

  // First device to sync.
  if (!remoteFile) {
    if (!hasRealShared(local)) return 'in-sync';
    await push(cfg, repo, local, lh, ls, undefined);
    return 'pushed';
  }

  // Nobody else changed anything since our last sync.
  if (base && remoteFile.sha === base.sha) {
    if (lh === base.hash) return 'in-sync';
    // An emptied app never wipes the other devices: take the synced data back instead.
    if (!hasRealShared(local)) { await adopt(local, lh, base.data, base.stamps ?? {}, true); return 'pulled'; }
    await push(cfg, repo, local, lh, ls, remoteFile.sha);
    return 'pushed';
  }

  const { data: remote, stamps: rs } = await decode(remoteFile.text);
  const rh = sharedHash(remote);
  const saveRemoteAsBase = () => saveBase({ repo, sha: remoteFile.sha, hash: rh, data: remote, stamps: rs });

  if (rh === lh) { await saveRemoteAsBase(); return 'in-sync'; }
  // Nothing here to keep (new install, erased, or unchanged since the last sync): fast-forward.
  if (!hasRealShared(local) || (base && lh === base.hash)) {
    await saveRemoteAsBase();
    await adopt(local, lh, remote, rs, true);
    return 'pulled';
  }

  let merged: SharedData;
  let stamps: Stamps;
  if (!base) {
    if (!hasRealShared(remote)) { await push(cfg, repo, local, lh, ls, remoteFile.sha); return 'pushed'; }
    const choice = await ui.askChoice();
    if (!choice) throw new Waiting('Sync is waiting for you to choose which data to keep. Tap Sync now.');
    if (choice === 'remote') { await saveRemoteAsBase(); await adopt(local, lh, remote, rs, true); return 'pulled'; }
    if (choice === 'local') { merged = local; stamps = ls; }
    else ({ data: merged, stamps } = merge3(null, local, remote, ls, rs));
  } else {
    ({ data: merged, stamps } = merge3(base.data, local, remote, ls, rs));
  }
  const mh = sharedHash(merged);
  await push(cfg, repo, merged, mh, stamps, remoteFile.sha);
  if (mh !== lh) await adopt(local, lh, merged, stamps, false);
  else await setLog(merged, stamps);
  return mh === rh ? 'pulled' : 'merged';
}

/** Decrypt (asking for the passphrase if needed) and upgrade a sync file. */
async function decode(text: string): Promise<{ data: SharedData; stamps: Stamps }> {
  const parsed = await openBackupText(text, ui.askPassphrase) as { app?: string; schemaVersion?: number; data?: unknown; stamps?: Stamps } | null;
  if (parsed === null) throw new Waiting('Sync needs the backup passphrase used on your other device. Tap Sync now to enter it.');
  if (parsed.app !== APP_ID || typeof parsed.schemaVersion !== 'number' || !parsed.data) throw new GitHubError('The sync file in the repository is damaged.');
  if (parsed.schemaVersion > SCHEMA_VERSION) throw new GitHubError('Another device saved with a newer version of the app. Reload this page to update, then sync again.');
  const d = migrate(parsed.schemaVersion, parsed.data);
  const data = sharedOf({ accounts: d.accounts ?? [], holdings: d.holdings ?? [], snapshots: d.snapshots ?? {}, flows: d.flows ?? {}, settings: d.settings ?? {} });
  return { data, stamps: parsed.stamps && typeof parsed.stamps === 'object' ? parsed.stamps : {} };
}

async function push(cfg: GitHubBackupConfig, repo: string, data: SharedData, hash: string, stamps: Stamps, sha: string | undefined) {
  const file = JSON.stringify({ app: APP_ID, schemaVersion: SCHEMA_VERSION, kind: 'sync', savedAt: new Date().toISOString(), device: deviceLabel(), data, stamps });
  const pass = useStore.getState().settings.backupPassphrase;
  const content = pass ? JSON.stringify(await encryptText(file, pass)) : file;
  const newSha = await writeVersioned(cfg, SYNC_PATH, content, `Sync from ${deviceLabel()}`, sha);
  await saveBase({ repo, sha: newSha, hash, data, stamps });
}

const saveBase = (b: Base) => set(BASE_KEY, b);

/**
 * Put synced data into the app. If you edited something while the sync was
 * running, that edit is merged on top (and goes out with the next sync).
 */
async function adopt(readLocal: SharedData, readHash: string, target: SharedData, targetStamps: Stamps, skipBackup: boolean) {
  const now = sharedOf(selectData(useStore.getState()));
  let next = target, stamps = targetStamps;
  if (sharedHash(now) !== readHash) {
    const ls = (await noteLocalChanges()).stamps;
    ({ data: next, stamps } = merge3(readLocal, sharedOf(selectData(useStore.getState())), target, ls, targetStamps));
  }
  useStore.getState().replaceData(applyShared(selectData(useStore.getState()), next));
  // These records came from the other device with its edit times: don't stamp them as edited here.
  await setLog(next, stamps);
  // The other device already backed this up; don't write the same backup again from here.
  if (skipBackup) markBackedUp();
}
