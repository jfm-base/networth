// Sends update-reminder notifications. Run by .github/workflows/reminders.yml in the
// private backup repository, which checks out this public repo for the script.
//
//   node scripts/remind.mjs plan <reminders-dir>   -> decides; writes <dir>/.plan.json, prints send=true|false
//   node scripts/remind.mjs send <reminders-dir>   -> sends what the plan says; updates <dir>/state.json
//
// The send step needs the `web-push` package; set WEB_PUSH_DIR to where it was installed.
import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { lastSlot } from '../src/core/schedule.ts';

const [mode, dir = 'reminders'] = process.argv.slice(2);
const CONFIG = join(dir, 'config.json');
const STATE = join(dir, 'state.json');
const PLAN = join(dir, '.plan.json');
const WINDOW_MS = 12 * 3600 * 1000; // a reminder more than 12h late is skipped, not sent

const readJson = (p, fallback) => {
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return fallback; }
};
const output = (k, v) => {
  console.log(`${k}=${v}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`);
};

/** Pure decision, exported for tests. */
export function plan(cfg, state, now = Date.now()) {
  const sends = [];
  const next = { ...state };
  if (!cfg || cfg.app !== 'networth-tracker') return { sends, state: next };
  if (cfg.testNonce && cfg.testNonce !== state.testNonce) {
    next.testNonce = cfg.testNonce;
    if (cfg.enabled) sends.push({ kind: 'test', title: 'Net Worth', body: 'Test notification: reminders are working.' });
  }
  const s = cfg.schedule;
  if (cfg.enabled && s && s.frequency && s.frequency !== 'off') {
    const slot = lastSlot(s, now);
    if (slot !== null && slot !== state.lastSlot) {
      const fresh = now - slot < WINDOW_MS;
      const setAfter = s.setAt && Date.parse(s.setAt) > slot;
      const done = cfg.lastUpdateAt && Date.parse(cfg.lastUpdateAt) >= slot;
      next.lastSlot = slot;
      if (fresh && !setAfter && !done) {
        sends.push({ kind: 'reminder', title: 'Time to update your net worth', body: 'Enter your latest balances and holdings.' });
      }
    }
  }
  // GitHub token expiry: warn 14 days and 3 days before (and once when it has expired).
  if (cfg.enabled && cfg.tokenExpiresAt && /^\d{4}-\d{2}-\d{2}$/.test(cfg.tokenExpiresAt)) {
    const days = Math.ceil((Date.parse(`${cfg.tokenExpiresAt}T00:00:00Z`) - now) / 86400000);
    const stage = days <= 0 ? 'expired' : days <= 3 ? '3' : days <= 14 ? '14' : null;
    const key = stage && `${cfg.tokenExpiresAt}:${stage}`;
    if (key && !(state.tokenWarned ?? []).includes(key)) {
      next.tokenWarned = [...(state.tokenWarned ?? []).filter((k) => k.startsWith(cfg.tokenExpiresAt)), key];
      sends.push({
        kind: 'token',
        title: stage === 'expired' ? 'GitHub backups have stopped' : `GitHub token expires in ${days} day${days === 1 ? '' : 's'}`,
        body: stage === 'expired'
          ? 'Your access token expired. Make a new one on GitHub and paste it in Settings › Backup.'
          : 'Make a new fine-grained token on GitHub and paste it in Net Worth › Settings › Backup.',
      });
    }
  }
  return { sends, state: next };
}

async function main() {
  const cfg = readJson(CONFIG, null);
  const state = readJson(STATE, {});
  if (mode === 'plan') {
    const p = plan(cfg, state);
    writeFileSync(PLAN, JSON.stringify(p));
    const changed = JSON.stringify(p.state) !== JSON.stringify(state);
    if (!p.sends.length && changed) writeFileSync(STATE, JSON.stringify({ ...p.state, checkedAt: new Date().toISOString() }, null, 1) + '\n');
    output('send', p.sends.length > 0);
    output('changed', changed || p.sends.length > 0);
    return;
  }
  if (mode === 'send') {
    const p = readJson(PLAN, { sends: [], state });
    const require = createRequire(join(process.env.WEB_PUSH_DIR || process.cwd(), 'noop.js'));
    const webpush = require('web-push');
    webpush.setVapidDetails(cfg.subject, cfg.vapid.publicKey, cfg.vapid.privateKey);
    const next = { ...p.state, checkedAt: new Date().toISOString() };
    for (const m of p.sends) {
      try {
        const r = await webpush.sendNotification(cfg.subscription, JSON.stringify({ title: m.title, body: m.body, url: m.kind === 'reminder' ? `${cfg.url}#/update` : m.kind === 'token' ? `${cfg.url}#/settings` : cfg.url, tag: `networth-${m.kind}` }), { TTL: 24 * 3600, urgency: 'normal' });
        next.lastSentAt = new Date().toISOString();
        next.lastResult = `${m.kind}: ${r.statusCode}`;
        delete next.error;
        console.log(`sent ${m.kind}: ${r.statusCode}`);
      } catch (e) {
        const code = e.statusCode;
        next.lastResult = `${m.kind}: failed ${code ?? ''}`.trim();
        next.error = code === 404 || code === 410
          ? 'This device is no longer subscribed. Turn notifications off and on again in Settings.'
          : `Sending failed${code ? ` (${code})` : ''}: ${String(e.body || e.message).slice(0, 200)}`;
        console.error(next.error);
      }
    }
    writeFileSync(STATE, JSON.stringify(next, null, 1) + '\n');
    return;
  }
  console.error('usage: remind.mjs plan|send <dir>');
  process.exit(2);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
