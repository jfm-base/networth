import { useEffect, useState } from 'react';
import { timeAgo, today } from '../core/dates';
import { getLocale } from '../core/format';
import { FREQUENCY_LABEL, nextSlot, type Frequency } from '../core/schedule';
import type { ReminderSettings } from '../core/types';
import { pushSupport } from '../core/webpush';
import { disablePush, enablePush, jobStatus, sendTestPush, syncReminders, updateDue, type JobStatus } from '../state/reminders';
import { useStore } from '../state/store';
import { toast } from './common';
import { DEFAULT_STALE_DAYS, STALE_CHOICES, staleAccounts } from '../core/stale';
import { useData } from '../state/store';

const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export const defaultReminders = (): ReminderSettings => ({
  frequency: 'off', weekday: 0, dayOfMonth: 1, hour: 18, timeZone: deviceZone(), anchor: today(), setAt: new Date().toISOString(),
});

const weekdayName = (d: number) => new Intl.DateTimeFormat(getLocale(), { weekday: 'long' }).format(new Date(Date.UTC(2026, 0, 4 + d)));
const hourName = (h: number) => new Intl.DateTimeFormat(getLocale(), { hour: 'numeric', minute: '2-digit' }).format(new Date(2026, 0, 1, h));
const when = (t: number) => new Intl.DateTimeFormat(getLocale(), { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(t));

export function RemindersCard() {
  const s = useStore((st) => st.settings);
  const setSettings = useStore((st) => st.setSettings);
  const r = s.reminders ?? defaultReminders();
  const on = r.frequency !== 'off';
  const next = on ? nextSlot(r) : null;

  const update = (p: Partial<ReminderSettings>) => {
    const nr: ReminderSettings = { ...r, ...p, timeZone: deviceZone(), setAt: new Date().toISOString() };
    if (p.frequency && p.frequency !== r.frequency) nr.anchor = today();
    setSettings({ reminders: nr });
  };

  return (
    <div className="card card-pad">
      <label className="field"><span className="lbl">Remind me to update balances</span>
        <select className="input" value={r.frequency} onChange={(e) => update({ frequency: e.target.value as Frequency })}>
          {(Object.keys(FREQUENCY_LABEL) as Frequency[]).map((f) => <option key={f} value={f}>{FREQUENCY_LABEL[f]}</option>)}
        </select>
      </label>
      {on && (
        <div className="btn-row" style={{ marginBottom: 14 }}>
          {(r.frequency === 'weekly' || r.frequency === 'biweekly') ? (
            <label className="field" style={{ margin: 0 }}><span className="lbl">Day</span>
              <select className="input" value={r.weekday} onChange={(e) => update({ weekday: +e.target.value })}>
                {[1, 2, 3, 4, 5, 6, 0].map((d) => <option key={d} value={d}>{weekdayName(d)}</option>)}
              </select>
            </label>
          ) : (
            <label className="field" style={{ margin: 0 }}><span className="lbl">Day of month</span>
              <select className="input" value={r.dayOfMonth} onChange={(e) => update({ dayOfMonth: +e.target.value })}>
                {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}.</option>)}
                <option value={31}>Last day</option>
              </select>
            </label>
          )}
          <label className="field" style={{ margin: 0 }}><span className="lbl">Time</span>
            <select className="input" value={r.hour} onChange={(e) => update({ hour: +e.target.value })}>
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourName(h)}</option>)}
            </select>
          </label>
        </div>
      )}
      {on && next !== null && (
        <p className="hint" style={{ margin: '0 4px 12px' }}>
          Next reminder: <b>{when(next)}</b>.{' '}
          {updateDue(s) ? 'An update is due now.' : s.lastUpdateAt ? `Last update ${timeAgo(s.lastUpdateAt)}.` : ''}
          {' '}Entering a balance, changing a holding or importing a spreadsheet counts as an update.
        </p>
      )}
      {on && <PushSection />}
      <label className="field" style={{ marginTop: on ? 14 : 0, marginBottom: 0 }}><span className="lbl">Flag accounts not updated in</span>
        <select className="input" value={s.staleDays ?? DEFAULT_STALE_DAYS} onChange={(e) => setSettings({ staleDays: +e.target.value, staleDismissedAt: undefined })}>
          {STALE_CHOICES.map((d) => <option key={d} value={d}>{d ? `${d} days` : 'Never'}</option>)}
        </select>
      </label>
      <p className="hint" style={{ margin: '8px 4px 0' }}>Marks each account you haven't entered or confirmed in that time. Automatic price updates don't count, since share counts can change too.</p>
    </div>
  );
}

function PushSection() {
  const s = useStore((st) => st.settings);
  const gh = s.githubBackup;
  const push = s.push;
  const support = pushSupport();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<JobStatus | null>(null);

  useEffect(() => {
    if (!gh?.token || !push?.enabled) return;
    let live = true;
    jobStatus().then((j) => live && setStatus(j)).catch(() => {});
    return () => { live = false; };
  }, [gh?.token, push?.enabled, push?.syncedAt]);

  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    try { await fn(); toast(ok); } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };

  let body;
  if (!gh?.token) {
    body = <p className="hint" style={{ margin: '0 4px' }}>You'll see a reminder banner in the app when an update is due. To also get a notification on your lock screen, set up <b>GitHub backup</b> below first: your private backup repository sends the notifications.</p>;
  } else if (support === 'not-installed') {
    body = <p className="hint" style={{ margin: '0 4px' }}>To get notifications, open Net Worth from your <b>Home Screen</b> (Safari › Share › Add to Home Screen). iPhone only allows notifications for installed web apps, on iOS 16.4 or later.</p>;
  } else if (support === 'unsupported') {
    body = <p className="hint" style={{ margin: '0 4px' }}>This browser can't receive web notifications. The in-app reminder banner still works.</p>;
  } else if (!push?.enabled) {
    body = (
      <>
        {support === 'denied' && <div className="banner banner-error">Notifications are turned off for Net Worth. Turn them on in iPhone Settings › Notifications › Net Worth, then try again.</div>}
        <button className="btn primary block" disabled={busy} onClick={() => run(enablePush, 'Notifications turned on')}>{busy ? 'Setting up…' : 'Turn on notifications'}</button>
        <p className="hint" style={{ margin: '10px 4px 0' }}>A scheduled job in your private repository <b>{gh.owner}/{gh.repo}</b> checks every hour and sends the notification. Reminders may arrive up to an hour late.</p>
      </>
    );
  } else {
    body = (
      <>
        {status && !status.workflowInstalled && (
          <div className="banner banner-error"><div>The reminder job isn't in {gh.owner}/{gh.repo} yet, so no notifications will be sent. It has to be added to that repository once, as <code>.github/workflows/reminders.yml</code> (see the app's README).</div></div>
        )}
        {(push.lastError || status?.error) && <div className="banner banner-error">{push.lastError || status?.error}</div>}
        <p className="hint" style={{ margin: '0 4px 12px' }}>
          Notifications are on for this device.
          {status?.lastSentAt && <> Last notification sent {timeAgo(status.lastSentAt)}.</>}
          {push.syncedAt && <> Settings saved to GitHub {timeAgo(push.syncedAt)}.</>}
        </p>
        <div className="btn-row">
          <button className="btn" disabled={busy} onClick={() => run(sendTestPush, 'Test requested. It should arrive within a minute or two.')}>Send a test</button>
          <button className="btn" disabled={busy} onClick={() => run(disablePush, 'Notifications turned off')}>Turn off</button>
        </div>
        {push.lastError && <button className="btn block" style={{ marginTop: 10 }} disabled={busy} onClick={() => run(async () => { await syncReminders(true); }, 'Saved')}>Retry</button>}
      </>
    );
  }
  return <div className="reminder-push">{body}</div>;
}

/** "Time to update" banner for the Accounts screen. */
/** Accounts not updated for a while (hidden while the general update reminder shows, or for 14 days after Dismiss). */
export function StaleBanner() {
  const data = useData();
  const s = data.settings;
  const stale = staleAccounts(data);
  const snoozed = s.staleDismissedAt && Date.now() - new Date(s.staleDismissedAt).getTime() < 14 * 86400000;
  if (!stale.length || snoozed || updateDue(s)) return null;
  const days = s.staleDays ?? DEFAULT_STALE_DAYS;
  const names = stale.map((x) => x.account.name);
  const list = names.length <= 2 ? names.join(' and ') : `${names[0]}, ${names[1]} and ${names.length - 2} more`;
  return (
    <div className="banner due-banner stale-banner">
      <div style={{ flex: 1 }}>
        <b>{stale.length === 1 ? '1 account needs' : `${stale.length} accounts need`} an update.</b>
        <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>{list} {stale.length === 1 ? "hasn't" : "haven't"} been updated in over {days} days.</div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <a className="btn small primary" href="#/update/stale">Update</a>
        <button className="btn small" onClick={() => useStore.getState().setSettings({ staleDismissedAt: new Date().toISOString() })}>Dismiss</button>
      </div>
    </div>
  );
}

export function UpdateDueBanner() {
  const s = useStore((st) => st.settings);
  const hasAccounts = useStore((st) => st.accounts.length > 0);
  // Re-check every minute while open.
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 60000); return () => clearInterval(t); }, []);
  if (!hasAccounts || !updateDue(s)) return null;
  return (
    <div className="banner due-banner">
      <div style={{ flex: 1 }}>
        <b>Time to update your balances.</b>
        <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>{s.lastUpdateAt ? `Last update ${timeAgo(s.lastUpdateAt)}.` : 'Enter current balances and holdings.'} It clears when you change any balance or holding.</div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <a className="btn small primary" href="#/update">Update now</a>
        <button className="btn small" onClick={() => useStore.getState().setSettings({ lastUpdateAt: new Date().toISOString() })}>Dismiss</button>
      </div>
    </div>
  );
}
