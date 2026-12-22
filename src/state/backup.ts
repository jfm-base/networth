import { SAMPLE_PREFIX } from '../core/sample';
import { today } from '../core/dates';
import { BACKUP_DIR, GitHubError, checkRepo, contentHash, downloadFile, putFile } from '../core/github';
import { decryptText, encryptText, isEncrypted, WrongPassphrase } from '../core/crypto';
import { toBackup } from '../core/io';
import type { AppData } from '../core/types';
import type { GitHubBackupConfig } from '../core/types';
import { selectData, useStore } from './store';

/** Whether the app holds anything of yours (not just sample data) worth backing up. */
export const hasRealData = () => useStore.getState().accounts.some((a) => !a.id.startsWith(SAMPLE_PREFIX));

/** Record the current data as already backed up (e.g. it just came from another device). */
export const markBackedUp = () => {
  const cur = useStore.getState().settings.githubBackup;
  if (cur) useStore.getState().setSettings({ githubBackup: { ...cur, lastHash: dataHash() } });
};

export type BackupOutcome = 'uploaded' | 'unchanged' | 'disabled';

const dataHash = () => {
  const d = selectData(useStore.getState());
  // Turning encryption on or off (or changing the passphrase) counts as a change.
  return contentHash(JSON.stringify([d.accounts, d.holdings, d.snapshots, d.flows, d.settings.backupPassphrase ? contentHash(d.settings.backupPassphrase) : '']));
};

/** The backup file's text: encrypted when a backup passphrase is set on this device. */
export async function backupText(data: AppData, pretty = false): Promise<string> {
  const plain = JSON.stringify(toBackup(data), null, pretty ? 1 : undefined);
  const pass = data.settings.backupPassphrase;
  return pass ? JSON.stringify(await encryptText(plain, pass)) : plain;
}

/**
 * Read a backup file's text, decrypting it if needed: first with this device's
 * passphrase, then by asking (`ask` returns null if the user cancels). A
 * passphrase that worked is kept, so later backups stay encrypted.
 */
export async function openBackupText(text: string, ask: (wrong: boolean) => Promise<string | null>): Promise<unknown | null> {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new GitHubError('That backup file is damaged.'); }
  if (!isEncrypted(parsed)) return parsed;
  const stored = useStore.getState().settings.backupPassphrase;
  if (stored) {
    try { return JSON.parse(await decryptText(parsed, stored)); } catch (e) { if (!(e instanceof WrongPassphrase)) throw e; }
  }
  let wrong = !!stored;
  for (;;) {
    const pass = await ask(wrong);
    if (pass === null) return null;
    try {
      const out = JSON.parse(await decryptText(parsed, pass));
      if (!useStore.getState().settings.backupPassphrase) useStore.getState().setSettings({ backupPassphrase: pass });
      return out;
    } catch (e) {
      if (!(e instanceof WrongPassphrase)) throw e;
      wrong = true;
    }
  }
}

let inFlight: Promise<BackupOutcome> | null = null;

const patchConfig = (p: Partial<GitHubBackupConfig>) => {
  const cur = useStore.getState().settings.githubBackup;
  if (cur) useStore.getState().setSettings({ githubBackup: { ...cur, ...p } });
};

/**
 * Upload today's backup to the configured private repo, if the data changed since
 * the last upload (or `force`). Refuses to write to a public repository.
 */
export function backupToGitHub(force = false): Promise<BackupOutcome> {
  if (inFlight) return inFlight;
  inFlight = (async (): Promise<BackupOutcome> => {
    const cfg = useStore.getState().settings.githubBackup;
    if (!cfg?.enabled || !cfg.token) return 'disabled';
    const data = selectData(useStore.getState());
    const hash = dataHash();
    if (!force && hash === cfg.lastHash) return 'unchanged';
    // Never let an erased, empty or sample-data app overwrite a real backup, even when asked to.
    if (!hasRealData()) return 'unchanged';
    try {
      const repo = await checkRepo(cfg);
      if (!repo.private) throw new GitHubError(`${repo.fullName} is public. Backups are paused so your finances aren't exposed. Make the repository private to resume.`);
      if (!repo.canWrite) throw new GitHubError('The token can read but not write. Give it "Contents: Read and write".');
      const date = today();
      await putFile(cfg, `${BACKUP_DIR}/${date}.json`, await backupText(data, true), `Backup ${date}`);
      const now = new Date().toISOString();
      patchConfig({ lastBackupAt: now, lastHash: hash, lastError: undefined });
      useStore.getState().setSettings({ lastBackupAt: now });
      return 'uploaded';
    } catch (e) {
      patchConfig({ lastError: (e as Error).message });
      throw e;
    }
  })().finally(() => { inFlight = null; });
  return inFlight;
}

/** Returns false if the user cancelled the passphrase prompt. */
export async function restoreFromGitHub(path: string, ask: (wrong: boolean) => Promise<string | null>): Promise<boolean> {
  const cfg = useStore.getState().settings.githubBackup;
  if (!cfg) throw new GitHubError('GitHub backup is not set up.');
  const parsed = await openBackupText(await downloadFile(cfg, path), ask);
  if (parsed === null) return false;
  useStore.getState().importBackup(parsed);
  // The restored data is what's in the repo now; no need to upload it again.
  patchConfig({ lastHash: dataHash() });
  return true;
}
