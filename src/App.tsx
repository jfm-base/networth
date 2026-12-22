import { useCallback, useEffect, useMemo, useState } from 'react';
import { currenciesInUse, earliestDate } from './core/calc';
import { today } from './core/dates';
import { setFormat } from './core/format';
import { missingCurrencies } from './core/fx';
import { useFxStore } from './state/fx';
import type { Range } from './core/dates';
import type { Category } from './core/types';
import { backupToGitHub } from './state/backup';
import { noteLocalChanges, setSyncUI, syncEnabled, syncNow } from './state/sync';
import { syncReminders } from './state/reminders';
import { useStore } from './state/store';
import { AccountScreen } from './ui/AccountScreen';
import { PromptHost, ToastHost, askPassphrase, toast } from './ui/common';
import { askSyncChoice } from './ui/GitHubBackup';
import { StaleBanner, UpdateDueBanner } from './ui/Reminders';
import { ReviewScreen } from './ui/ReviewScreen';
import { UpdateScreen } from './ui/UpdateScreen';
import { LockScreen, useAppLock } from './ui/Lock';
import { TokenExpiryBanner } from './ui/GitHubBackup';
import { AccountForm } from './ui/forms';
import { Icon } from './ui/icons';
import { InvestmentsScreen } from './ui/InvestmentsScreen';
import { NetWorthScreen } from './ui/NetWorthScreen';
import { SettingsScreen } from './ui/SettingsScreen';
import { RetirementScreen } from './ui/RetirementScreen';
import { applyTheme } from './ui/theme';

type Route = { name: 'home' } | { name: 'investments' } | { name: 'retirement' } | { name: 'settings' } | { name: 'update'; stale?: boolean } | { name: 'review'; year?: number } | { name: 'account'; id: string };

const parse = (h: string): Route => {
  const m = h.match(/^#\/account\/(.+)$/);
  if (m) return { name: 'account', id: decodeURIComponent(m[1]) };
  if (h === '#/investments') return { name: 'investments' };
  if (h === '#/retirement') return { name: 'retirement' };
  if (h === '#/settings') return { name: 'settings' };
  if (h === '#/update') return { name: 'update' };
  if (h === '#/update/stale') return { name: 'update', stale: true };
  const rv = h.match(/^#\/review(?:\/(\d{4}))?$/);
  if (rv) return { name: 'review', year: rv[1] ? +rv[1] : undefined };
  return { name: 'home' };
};

const STALE_MS = 60 * 60 * 1000;

export default function App() {
  const [route, setRoute] = useState<Route>(() => parse(location.hash));
  const hydrated = useStore((s) => s.hydrated);
  const hide = useStore((s) => !!s.settings.hideAmounts);
  const base = useStore((s) => s.settings.baseCurrency || 'USD');
  const locale = useStore((s) => s.settings.locale);
  // Set before children render so every amount and date uses the current choice.
  useMemo(() => setFormat({ locale, base }), [locale, base]);
  const ccyKey = useStore((s) => currenciesInUse(s, base).sort().join(','));
  const fxTable = useFxStore((s) => s.table);
  const fxLoading = useFxStore((s) => s.loading);
  const missingFx = missingCurrencies(fxTable, ccyKey.split(','));
  const accountName = useStore((s) => (route.name === 'account' ? s.accounts.find((a) => a.id === route.id)?.name : undefined));
  const [range, setRange] = useState<Range>('1M');
  const [adding, setAdding] = useState<null | { category?: Category }>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const on = () => { setRoute(parse(location.hash)); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  useEffect(() => { document.body.classList.toggle('private', hide); }, [hide]);
  const theme = useStore((s) => s.settings.theme ?? 'system');
  useEffect(() => applyTheme(theme), [theme]);

  const refresh = useCallback(async (quiet = false) => {
    const s = useStore.getState();
    if (!s.settings.finnhubKey) { if (!quiet) toast('Add a Finnhub API key in Settings first'); return; }
    setRefreshing(true);
    const r = await s.refreshPrices();
    setRefreshing(false);
    if (!quiet || r.failed.length) {
      toast(r.failed.length ? `Updated ${r.updated}; no quote for ${r.failed.map((f) => f.symbol).join(', ')}` : `Updated ${r.updated} price${r.updated === 1 ? '' : 's'}`);
    }
  }, []);

  // Keep data from being evicted, and refresh prices on launch / when returning to the app.
  useEffect(() => {
    if (!hydrated) return;
    navigator.storage?.persist?.().catch(() => {});
    const maybe = () => {
      const s = useStore.getState();
      const last = s.settings.lastPriceRefresh ? new Date(s.settings.lastPriceRefresh).getTime() : 0;
      const hasAuto = s.holdings.some((h) => h.priceSource === 'auto' && h.symbol);
      if (s.settings.finnhubKey && hasAuto && Date.now() - last > STALE_MS) refresh(true);
    };
    maybe();
    const onVis = () => document.visibilityState === 'visible' && maybe();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [hydrated, refresh]);

  // Exchange rates: on launch, when a new currency appears, and when returning to the app (refreshes if stale).
  useEffect(() => {
    if (!hydrated) return;
    const go = () => {
      const st = useStore.getState();
      const b = st.settings.baseCurrency || 'USD';
      useFxStore.getState().ensure(currenciesInUse(st, b), earliestDate(st, st.accounts) ?? today());
    };
    go();
    const onVis = () => document.visibilityState === 'visible' && go();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [hydrated, ccyKey]);

  // Sync and automatic GitHub backup: on launch, when returning to the app, every minute while open,
  // ~20s after any change, and when the app goes to the background. Sync always runs first, so a
  // backup never overwrites another device's changes.
  useEffect(() => {
    if (!hydrated) return;
    setSyncUI({ askPassphrase, askChoice: askSyncChoice });
    let warned = false;
    const fail = (e: unknown) => {
      if (navigator.onLine === false) return; // offline: nothing is lost, it syncs on reconnect
      if (!warned) { warned = true; toast(`GitHub sync failed: ${(e as Error).message}`); }
    };
    const sync = async () => {
      const out = await syncNow();
      if (out === 'pulled' || out === 'merged') toast('Updated with changes from your other device');
      return out;
    };
    const run = () => sync().then((out) => (out === 'offline' ? undefined : backupToGitHub())).then(() => { warned = false; }, fail);
    run();
    const poll = window.setInterval(() => { if (document.visibilityState === 'visible') sync().catch(fail); }, 60000);
    const onShow = () => { if (document.visibilityState === 'visible') sync().catch(fail); };
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('online', run);
    let timer: number | undefined;
    let noteTimer: number | undefined;
    const unsub = useStore.subscribe((s, prev) => {
      if (s.accounts !== prev.accounts || s.holdings !== prev.holdings || s.snapshots !== prev.snapshots || s.flows !== prev.flows) {
        clearTimeout(timer);
        timer = window.setTimeout(run, 20000);
      }
      // Note edit times right away (also offline), so newer edits win when devices are merged.
      if (syncEnabled(s.settings.githubBackup) && (s.accounts !== prev.accounts || s.holdings !== prev.holdings || s.snapshots !== prev.snapshots || s.flows !== prev.flows || s.settings !== prev.settings)) {
        clearTimeout(noteTimer);
        noteTimer = window.setTimeout(() => { noteLocalChanges(); }, 1500);
      }
    });
    const onHide = () => { if (document.visibilityState === 'hidden') { clearTimeout(timer); run(); } };
    document.addEventListener('visibilitychange', onHide);
    return () => { unsub(); clearTimeout(timer); clearTimeout(noteTimer); window.removeEventListener('online', run); clearInterval(poll); document.removeEventListener('visibilitychange', onHide); document.removeEventListener('visibilitychange', onShow); };
  }, [hydrated]);

  // Push reminders: keep reminders/config.json in the backup repo in step with the schedule.
  useEffect(() => {
    if (!hydrated) return;
    const run = () => { if (useStore.getState().settings.push?.enabled) syncReminders().catch(() => {}); };
    run();
    let timer: number | undefined;
    const unsub = useStore.subscribe((s, prev) => {
      if (s.settings !== prev.settings) { clearTimeout(timer); timer = window.setTimeout(run, 3000); }
    });
    const onVis = () => document.visibilityState === 'visible' && run();
    document.addEventListener('visibilitychange', onVis);
    return () => { unsub(); clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); };
  }, [hydrated]);

  const { locked, unlock } = useAppLock(hydrated);

  if (!hydrated) return <div className="splash">Loading…</div>;
  if (locked) return <LockScreen onUnlock={unlock} />;

  const sub = route.name === 'account' || route.name === 'update' || route.name === 'review';
  const title = route.name === 'review' ? 'Year in review' : route.name === 'update' ? (route.stale ? 'Update stale accounts' : 'Update balances') : route.name === 'account' ? accountName ?? 'Account' : route.name === 'investments' ? 'Investments' : route.name === 'retirement' ? 'Retirement' : route.name === 'settings' ? 'Settings' : 'Accounts';
  const tab = sub ? null : route.name;

  return (
    <div className="app">
      <header className="topbar">
        <div className="pill">
          {sub
            ? <button className="icon-btn" aria-label="Back" onClick={() => (history.length > 1 ? history.back() : (location.hash = '#/'))}><Icon.back /></button>
            : <button className="icon-btn" aria-label={hide ? 'Show amounts' : 'Hide amounts'} onClick={() => useStore.getState().setSettings({ hideAmounts: !hide })}>{hide ? <Icon.eyeOff /> : <Icon.eye />}</button>}
        </div>
        <h1>{title}</h1>
        <div className="pill">
          <button className={`icon-btn ${refreshing ? 'spin' : ''}`} aria-label="Refresh prices" onClick={() => refresh()} disabled={refreshing}><Icon.refresh /></button>
        </div>
      </header>

      {missingFx.length > 0 && route.name !== 'settings' && (
        <div className="banner" style={{ marginTop: 8 }}>
          {fxLoading ? 'Loading exchange rates…' : <>No exchange rates yet for {missingFx.join(', ')}, so those amounts count 1:1 in totals. <a className="link" href="#/settings">Check Settings</a></>}
        </div>
      )}
      {route.name === 'home' && <TokenExpiryBanner />}
      {route.name === 'home' && <UpdateDueBanner />}
      {route.name === 'home' && <StaleBanner />}
      {route.name === 'home' && <NetWorthScreen range={range} setRange={setRange} onAdd={(c) => setAdding({ category: c })} />}
      {route.name === 'investments' && <InvestmentsScreen range={range} setRange={setRange} onAdd={() => setAdding({ category: 'investment' })} onRefresh={() => refresh()} refreshing={refreshing} />}
      {route.name === 'retirement' && <RetirementScreen />}
      {route.name === 'settings' && <SettingsScreen />}
      {route.name === 'update' && <UpdateScreen key={route.stale ? 's' : 'a'} staleOnly={route.stale} />}
      {route.name === 'review' && <ReviewScreen year={route.year} />}
      {route.name === 'account' && <AccountScreen key={route.id} id={route.id} range={range} setRange={setRange} />}

      <nav className="tabbar">
        <div className="tabs">
          <a className={`tab ${tab === 'home' ? 'on' : ''}`} href="#/" aria-label="Accounts"><Icon.layers /></a>
          <a className={`tab ${tab === 'investments' ? 'on' : ''}`} href="#/investments" aria-label="Investments"><Icon.pie /></a>
          <a className={`tab ${tab === 'retirement' ? 'on' : ''}`} href="#/retirement" aria-label="Retirement"><Icon.sunrise /></a>
          <a className={`tab ${tab === 'settings' ? 'on' : ''}`} href="#/settings" aria-label="Settings"><Icon.gear /></a>
        </div>
        <button className="fab" aria-label="Add account" onClick={() => setAdding({ category: route.name === 'investments' ? 'investment' : undefined })}><Icon.plus /></button>
      </nav>

      {adding && <AccountForm defaultCategory={adding.category} onClose={() => setAdding(null)} onCreated={(id) => (location.hash = `#/account/${id}`)} />}
      <ToastHost />
      <PromptHost />
    </div>
  );
}
