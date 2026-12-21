import { GitHubError, checkRepo, contentHash, putFile, readFileIfExists } from '../core/github';
import { isDue, lastSlot } from '../core/schedule';
import type { PushConfig, Settings } from '../core/types';
import { generateVapidKeys, subscribe, unsubscribe } from '../core/webpush';
import { useStore } from './store';

/**
 * Push reminders: the app writes reminders/config.json into the private backup
 * repository, and a GitHub Actions job there (reminders.yml) reads it every hour
 * and sends the notification when a reminder is due.
 */
export const REMINDER_DIR = 'reminders';
export const CONFIG_PATH = `${REMINDER_DIR}/config.json`;
export const STATE_PATH = `${REMINDER_DIR}/state.json`;
export const WORKFLOW_PATH = '.github/workflows/reminders.yml';

const settings = () => useStore.getState().settings;
const patchPush = (p: Partial<PushConfig>) => {
  const cur = settings().push;
  if (cur) useStore.getState().setSettings({ push: { ...cur, ...p } });
};

export const appUrl = () => location.origin + location.pathname;

/** The update the job should know about: the reminder time it has been answered for, if any. */
const answeredSlot = (s: Settings): number | null => {
  if (!s.reminders || !s.lastUpdateAt) return null;
  const slot = lastSlot(s.reminders);
  return slot !== null && Date.parse(s.lastUpdateAt) >= slot ? slot : null;
};

const configFor = (s: Settings, p: PushConfig) => ({
  app: 'networth-tracker',
  version: 1,
  enabled: p.enabled,
  schedule: s.reminders ?? null,
  lastUpdateAt: s.lastUpdateAt ?? null,
  url: appUrl(),
  subject: appUrl(),
  subscription: p.subscription,
  vapid: { publicKey: p.publicKey, privateKey: p.privateKey },
  testNonce: p.testNonce ?? null,
  tokenExpiresAt: s.githubBackup?.tokenExpiresAt ?? null,
});

/** Hash of what matters to the job; lastUpdateAt only counts once per reminder period. */
const syncHash = (s: Settings, p: PushConfig) =>
  contentHash(JSON.stringify([p.enabled, s.reminders, answeredSlot(s), p.subscription.endpoint, p.publicKey, p.testNonce, appUrl(), s.githubBackup?.tokenExpiresAt]));

let inFlight: Promise<boolean> | null = null;

/** Write reminders/config.json if anything the job needs has changed (or `force`). */
export function syncReminders(force = false): Promise<boolean> {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const s = settings();
    const gh = s.githubBackup;
    const p = s.push;
    if (!p || !gh?.token) return false;
    const hash = syncHash(s, p);
    if (!force && hash === p.syncedHash) return false;
    try {
      const repo = await checkRepo(gh);
      if (!repo.private) throw new GitHubError(`${repo.fullName} is public. Reminders are paused so your notification keys aren't exposed.`);
      await putFile(gh, CONFIG_PATH, JSON.stringify(configFor(s, p), null, 1), 'Update reminder settings');
      patchPush({ syncedAt: new Date().toISOString(), syncedHash: hash, lastError: undefined });
      return true;
    } catch (e) {
      patchPush({ lastError: (e as Error).message });
      throw e;
    }
  })().finally(() => { inFlight = null; });
  return inFlight;
}

/** Turn on notifications for this device (call from a tap). */
export async function enablePush(): Promise<void> {
  if (!settings().githubBackup?.token) throw new Error('Connect GitHub backup first: notifications are sent from your backup repository.');
  const cur = settings().push;
  const keys = cur ? { publicKey: cur.publicKey, privateKey: cur.privateKey } : await generateVapidKeys();
  const sub = await subscribe(keys.publicKey);
  if (!sub.endpoint) throw new Error('This device did not return a push address.');
  useStore.getState().setSettings({
    push: { ...cur, ...keys, subscription: { endpoint: sub.endpoint, keys: sub.keys }, enabled: true, syncedHash: undefined, lastError: undefined },
  });
  await syncReminders(true);
}

export async function disablePush(): Promise<void> {
  const cur = settings().push;
  if (!cur) return;
  useStore.getState().setSettings({ push: { ...cur, enabled: false } });
  try { await syncReminders(true); } finally { await unsubscribe().catch(() => {}); }
  useStore.getState().setSettings({ push: undefined });
}

/** Ask the job to send a test notification now (it runs when the config changes). */
export async function sendTestPush(): Promise<void> {
  const cur = settings().push;
  if (!cur) throw new Error('Notifications are not turned on.');
  patchPush({ testNonce: crypto.randomUUID?.() ?? String(Date.now()) });
  await syncReminders(true);
}

export interface JobStatus {
  workflowInstalled: boolean;
  lastSentAt?: string;
  lastResult?: string;
  error?: string;
  checkedAt?: string;
}

/** What the job last did (reminders/state.json) and whether it's installed. */
export async function jobStatus(): Promise<JobStatus> {
  const gh = settings().githubBackup;
  if (!gh?.token) return { workflowInstalled: false };
  const [wf, st] = await Promise.all([readFileIfExists(gh, WORKFLOW_PATH), readFileIfExists(gh, STATE_PATH)]);
  let state: Partial<JobStatus> = {};
  try { state = st ? JSON.parse(st) : {}; } catch { /* ignore */ }
  return { workflowInstalled: wf !== null, lastSentAt: state.lastSentAt, lastResult: state.lastResult, error: state.error, checkedAt: state.checkedAt };
}

/** Is an update due right now (for the in-app banner)? */
export const updateDue = (s: Settings, now = Date.now()) =>
  !!s.reminders && isDue(s.reminders, s.lastUpdateAt, now, s.reminders.setAt);
