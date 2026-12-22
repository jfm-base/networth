import { del, get, set } from 'idb-keyval';
import { GitHubError, VersionConflict, readVersioned, writeVersioned } from '../core/github';
import { APP_ID, SCHEMA_VERSION, migrate } from '../core/io';
import { encryptText } from '../core/crypto';
import { applyShared, hasRealShared, merge3, sharedHash, sharedOf, type SharedData } from '../core/sync';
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

interface Base { repo: string; sha: string; hash: string; data: SharedData }

export type SyncOutcome = 'off' | 'in-sync' | 'pushed' | 'pulled' | 'merged' | 'waiting';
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

export const clearSyncBase = () => del(BASE_KEY).catch(() => {});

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
    try {
      const out = await once(cfg!);
      patch({ lastSyncAt: new Date().toISOString(), syncError: undefined });
      return out;
    } catch (e) {
      if (e instanceof VersionConflict) continue; // another device wrote first: read again and merge
      if (e instanceof Waiting) { waiting = true; patch({ syncError: e.message }); return 'waiting'; }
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
  const remoteFile = await readVersioned(cfg, SYNC_PATH);

  // First device to sync.
  if (!remoteFile) {
    if (!hasRealShared(local)) return 'in-sync';
    await push(cfg, repo, local, lh, undefined);
    return 'pushed';
  }

  // Nobody else changed anything since our last sync.
  if (base && remoteFile.sha === base.sha) {
    if (lh === base.hash) return 'in-sync';
    // An emptied app never wipes the other devices: take the synced data back instead.
    if (!hasRealShared(local)) { adopt(local, lh, base.data, true); return 'pulled'; }
    await push(cfg, repo, local, lh, remoteFile.sha);
    return 'pushed';
  }

  const remote = await decode(remoteFile.text);
  const rh = sharedHash(remote);
  const saveRemoteAsBase = () => saveBase({ repo, sha: remoteFile.sha, hash: rh, data: remote });

  if (rh === lh) { await saveRemoteAsBase(); return 'in-sync'; }
  // Nothing here to keep (new install, erased, or unchanged since the last sync): fast-forward.
  if (!hasRealShared(local) || (base && lh === base.hash)) {
    await saveRemoteAsBase();
    adopt(local, lh, remote, true);
    return 'pulled';
  }

  let merged: SharedData;
  if (!base) {
    if (!hasRealShared(remote)) { await push(cfg, repo, local, lh, remoteFile.sha); return 'pushed'; }
    const choice = await ui.askChoice();
    if (!choice) throw new Waiting('Sync is waiting for you to choose which data to keep. Tap Sync now.');
    if (choice === 'remote') { await saveRemoteAsBase(); adopt(local, lh, remote, true); return 'pulled'; }
    merged = choice === 'local' ? local : merge3(null, local, remote).data;
  } else {
    merged = merge3(base.data, local, remote).data;
  }
  const mh = sharedHash(merged);
  await push(cfg, repo, merged, mh, remoteFile.sha);
  if (mh !== lh) adopt(local, lh, merged, false);
  return mh === rh ? 'pulled' : 'merged';
}

/** Decrypt (asking for the passphrase if needed) and upgrade a sync file. */
async function decode(text: string): Promise<SharedData> {
  const parsed = await openBackupText(text, ui.askPassphrase) as { app?: string; schemaVersion?: number; data?: unknown } | null;
  if (parsed === null) throw new Waiting('Sync needs the backup passphrase used on your other device. Tap Sync now to enter it.');
  if (parsed.app !== APP_ID || typeof parsed.schemaVersion !== 'number' || !parsed.data) throw new GitHubError('The sync file in the repository is damaged.');
  if (parsed.schemaVersion > SCHEMA_VERSION) throw new GitHubError('Another device saved with a newer version of the app. Reload this page to update, then sync again.');
  const d = migrate(parsed.schemaVersion, parsed.data);
  return sharedOf({ accounts: d.accounts ?? [], holdings: d.holdings ?? [], snapshots: d.snapshots ?? {}, flows: d.flows ?? {}, settings: d.settings ?? {} });
}

async function push(cfg: GitHubBackupConfig, repo: string, data: SharedData, hash: string, sha: string | undefined) {
  const file = JSON.stringify({ app: APP_ID, schemaVersion: SCHEMA_VERSION, kind: 'sync', savedAt: new Date().toISOString(), device: deviceLabel(), data });
  const pass = useStore.getState().settings.backupPassphrase;
  const content = pass ? JSON.stringify(await encryptText(file, pass)) : file;
  const newSha = await writeVersioned(cfg, SYNC_PATH, content, `Sync from ${deviceLabel()}`, sha);
  await saveBase({ repo, sha: newSha, hash, data });
}

const saveBase = (b: Base) => set(BASE_KEY, b);

/**
 * Put synced data into the app. If you edited something while the sync was
 * running, that edit is merged on top (and goes out with the next sync).
 */
function adopt(readLocal: SharedData, readHash: string, target: SharedData, skipBackup: boolean) {
  const st = useStore.getState();
  const now = sharedOf(selectData(st));
  const next = sharedHash(now) === readHash ? target : merge3(readLocal, now, target).data;
  st.replaceData(applyShared(selectData(useStore.getState()), next));
  // The other device already backed this up; don't write the same backup again from here.
  if (skipBackup) markBackedUp();
}
