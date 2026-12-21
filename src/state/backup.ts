import { today } from '../core/dates';
import { BACKUP_DIR, GitHubError, checkRepo, contentHash, downloadFile, putFile } from '../core/github';
import { toBackup } from '../core/io';
import type { GitHubBackupConfig } from '../core/types';
import { selectData, useStore } from './store';

export type BackupOutcome = 'uploaded' | 'unchanged' | 'disabled';

const dataHash = () => {
  const d = selectData(useStore.getState());
  return contentHash(JSON.stringify([d.accounts, d.holdings, d.snapshots]));
};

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
    // Never let an erased/empty app silently overwrite a real backup.
    if (!force && data.accounts.length === 0) return 'unchanged';
    try {
      const repo = await checkRepo(cfg);
      if (!repo.private) throw new GitHubError(`${repo.fullName} is public. Backups are paused so your finances aren't exposed. Make the repository private to resume.`);
      if (!repo.canWrite) throw new GitHubError('The token can read but not write. Give it "Contents: Read and write".');
      const date = today();
      await putFile(cfg, `${BACKUP_DIR}/${date}.json`, JSON.stringify(toBackup(data), null, 1), `Backup ${date}`);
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

export async function restoreFromGitHub(path: string): Promise<void> {
  const cfg = useStore.getState().settings.githubBackup;
  if (!cfg) throw new GitHubError('GitHub backup is not set up.');
  const text = await downloadFile(cfg, path);
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new GitHubError('That backup file is damaged.'); }
  useStore.getState().importBackup(parsed);
  // The restored data is what's in the repo now; no need to upload it again.
  patchConfig({ lastHash: dataHash() });
}
