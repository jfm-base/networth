import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import { del, get, set } from 'idb-keyval';
import { currentSnapshot, round2, upsertSnapshot } from '../core/calc';
import { today } from '../core/dates';
import { deviceSettings, fromBackup, migrate } from '../core/io';
import { guessCurrency } from '../core/format';
import { getFx } from './fx';
import { fetchQuotes } from '../core/prices';
import { sampleData, withoutSample } from '../core/sample';
import { emptyData, type Account, type AppData, type Flow, type Holding, type ISODate, type Settings } from '../core/types';

const idbStorage: StateStorage = {
  getItem: async (k) => (await get<string>(k)) ?? null,
  setItem: (k, v) => set(k, v),
  removeItem: (k) => del(k),
};

export const uid = () =>
  (crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

export interface RefreshResult { updated: number; failed: { symbol: string; error: string }[] }

export type Undo = () => void;

/** Insert or replace a flow, keeping each account's list sorted by date. */
const putFlow = (flows: Record<string, Flow[]>, f: Flow): Record<string, Flow[]> => ({
  ...flows,
  [f.accountId]: [...(flows[f.accountId] ?? []).filter((x) => x.id !== f.id), f].sort((a, b) => a.date.localeCompare(b.date)),
});

/** Mark an account as just updated by you. */
const reviewed = (accounts: Account[], id: string): Account[] => {
  const now = new Date().toISOString();
  return accounts.map((a) => (a.id === id ? { ...a, reviewedAt: now } : a));
};

/** Put `item` back at `index` (or the end) unless something with its id is already there. */
const reinsert = <T extends { id: string }>(list: T[], item: T, index: number): T[] =>
  list.some((x) => x.id === item.id) ? list : [...list.slice(0, index), item, ...list.slice(index)];

interface Actions {
  addAccount(a: Omit<Account, 'id' | 'createdAt'>): string;
  updateAccount(id: string, patch: Partial<Account>): void;
  /** Each delete returns a function that undoes it. */
  deleteAccount(id: string): Undo;
  /** Record a balance. Today (default) also updates the live balance; past dates backfill history. */
  setBalance(id: string, value: number, date?: ISODate): void;
  /** Add or overwrite a historical total for a holdings account (no holdings detail). */
  setHistoricalValue(id: string, value: number, date: ISODate): void;
  deleteSnapshot(accountId: string, date: ISODate): Undo;
  /** Record a contribution (+) or withdrawal (−). Returns its id. */
  addFlow(f: Omit<Flow, 'id'>): string;
  updateFlow(f: Flow, previousDate?: ISODate): void;
  deleteFlow(accountId: string, id: string): Undo;
  /** Record today's value unchanged ("no change" in the update flow). */
  confirmAccount(id: string): void;
  upsertHolding(h: Omit<Holding, 'id'> & { id?: string }): string;
  deleteHolding(id: string): Undo;
  refreshPrices(): Promise<RefreshResult>;
  setSettings(p: Partial<Settings>): void;
  replaceData(d: AppData): void;
  importBackup(raw: unknown): void;
  loadSample(): void;
  clearSample(): void;
  resetAll(): void;
  /** Erase everything on this device, including keys, tokens and the lock. */
  wipeDevice(): void;
}

export type Store = AppData & Actions & { hydrated: boolean };

/** Marks that values were entered by hand now (clears a due update reminder). */
const touched = (st: Settings): Settings => ({ ...st, lastUpdateAt: new Date().toISOString() });

/** Recompute today's snapshot for an account from its live state. */
const snapToday = (d: AppData, accountId: string): AppData['snapshots'] => {
  const a = d.accounts.find((x) => x.id === accountId);
  if (!a) return d.snapshots;
  return { ...d.snapshots, [a.id]: upsertSnapshot(d.snapshots[a.id], currentSnapshot(d, a, getFx())) };
};

const dataOf = (s: Store): AppData => ({ accounts: s.accounts, holdings: s.holdings, snapshots: s.snapshots, flows: s.flows ?? {}, settings: s.settings });

export const useStore = create<Store>()(
  persist(
    (setState, getState) => ({
      ...emptyData(),
      hydrated: false,

      addAccount(input) {
        const id = uid();
        const now = new Date().toISOString();
        const a: Account = { ...input, id, createdAt: now, balanceUpdatedAt: now, reviewedAt: now };
        setState((s) => {
          const d = { ...dataOf(s), accounts: [...s.accounts, a] };
          return { accounts: d.accounts, snapshots: snapToday(d, id) };
        });
        return id;
      },

      updateAccount(id, patch) {
        setState((s) => {
          const valueChanged = 'balance' in patch || 'tracking' in patch;
          const reviewed = 'balance' in patch ? { reviewedAt: new Date().toISOString() } : {};
          const accounts = s.accounts.map((a) => (a.id === id ? { ...a, ...patch, ...reviewed } : a));
          const d = { ...dataOf(s), accounts };
          return { accounts, snapshots: valueChanged ? snapToday(d, id) : s.snapshots };
        });
      },

      deleteAccount(id) {
        const before = getState();
        const index = before.accounts.findIndex((a) => a.id === id);
        const account = before.accounts[index];
        const holdings = before.holdings.filter((h) => h.accountId === id);
        const snaps = before.snapshots[id];
        const accountFlows = before.flows?.[id];
        setState((s) => {
          const snapshots = { ...s.snapshots };
          delete snapshots[id];
          const flows = { ...s.flows };
          delete flows[id];
          return {
            accounts: s.accounts.filter((a) => a.id !== id),
            holdings: s.holdings.filter((h) => h.accountId !== id),
            snapshots,
            flows,
          };
        });
        return () => {
          if (!account) return;
          setState((s) => ({
            accounts: reinsert(s.accounts, account, index),
            holdings: [...s.holdings, ...holdings.filter((h) => !s.holdings.some((x) => x.id === h.id))],
            snapshots: snaps ? { ...s.snapshots, [id]: snaps } : s.snapshots,
            flows: accountFlows ? { ...s.flows, [id]: accountFlows } : s.flows,
          }));
        };
      },

      setBalance(id, value, date = today()) {
        value = round2(value);
        setState((s) => {
          const list = upsertSnapshot(s.snapshots[id], { accountId: id, date, value });
          const isLatest = list[list.length - 1].date === date;
          const accounts = isLatest
            ? s.accounts.map((a) => (a.id === id ? { ...a, balance: value, balanceUpdatedAt: new Date().toISOString(), reviewedAt: new Date().toISOString() } : a))
            : s.accounts;
          return { accounts, snapshots: { ...s.snapshots, [id]: list }, settings: touched(s.settings) };
        });
      },

      addFlow(f) {
        const id = uid();
        setState((s) => ({ flows: putFlow(s.flows ?? {}, { ...f, amount: round2(f.amount), id }) }));
        return id;
      },

      updateFlow(f) {
        setState((s) => ({ flows: putFlow(s.flows ?? {}, { ...f, amount: round2(f.amount) }) }));
      },

      deleteFlow(accountId, id) {
        const removed = getState().flows?.[accountId]?.find((x) => x.id === id);
        setState((s) => ({ flows: { ...s.flows, [accountId]: (s.flows?.[accountId] ?? []).filter((x) => x.id !== id) } }));
        return () => { if (removed) setState((s) => ({ flows: putFlow(s.flows ?? {}, removed) })); };
      },

      confirmAccount(id) {
        setState((s) => {
          const nowIso = new Date().toISOString();
          const accounts = s.accounts.map((a) => (a.id !== id ? a : a.tracking === 'balance' ? { ...a, balanceUpdatedAt: nowIso, reviewedAt: nowIso } : { ...a, reviewedAt: nowIso }));
          return { accounts, snapshots: snapToday({ ...dataOf(s), accounts }, id), settings: touched(s.settings) };
        });
      },

      setHistoricalValue(id, value, date) {
        setState((s) => ({ snapshots: { ...s.snapshots, [id]: upsertSnapshot(s.snapshots[id], { accountId: id, date, value: round2(value) }) } }));
      },

      deleteSnapshot(accountId, date) {
        const before = getState();
        const removed = before.snapshots[accountId]?.find((x) => x.date === date);
        const prevBalance = before.accounts.find((x) => x.id === accountId)?.balance;
        setState((s) => {
          const list = (s.snapshots[accountId] ?? []).filter((x) => x.date !== date);
          const a = s.accounts.find((x) => x.id === accountId);
          let accounts = s.accounts;
          // If the newest balance entry was removed, fall back to the previous one.
          if (a && a.tracking === 'balance' && list.length && date > list[list.length - 1].date) {
            const prev = list[list.length - 1].value;
            accounts = s.accounts.map((x) => (x.id === accountId ? { ...x, balance: prev } : x));
          }
          return { accounts, snapshots: { ...s.snapshots, [accountId]: list } };
        });
        return () => {
          if (!removed) return;
          setState((s) => ({
            snapshots: { ...s.snapshots, [accountId]: upsertSnapshot(s.snapshots[accountId], removed) },
            accounts: prevBalance === undefined ? s.accounts : s.accounts.map((x) => (x.id === accountId ? { ...x, balance: prevBalance } : x)),
          }));
        };
      },

      upsertHolding(input) {
        const id = input.id ?? uid();
        setState((s) => {
          const h: Holding = { ...input, id };
          const exists = s.holdings.some((x) => x.id === id);
          const holdings = exists ? s.holdings.map((x) => (x.id === id ? h : x)) : [...s.holdings, h];
          const accounts = reviewed(s.accounts, h.accountId);
          const d = { ...dataOf(s), accounts, holdings };
          return { accounts, holdings, snapshots: snapToday(d, h.accountId), settings: touched(s.settings) };
        });
        return id;
      },

      deleteHolding(id) {
        const before = getState();
        const index = before.holdings.findIndex((x) => x.id === id);
        const removed = before.holdings[index];
        setState((s) => {
          const h = s.holdings.find((x) => x.id === id);
          const holdings = s.holdings.filter((x) => x.id !== id);
          const accounts = h ? reviewed(s.accounts, h.accountId) : s.accounts;
          const d = { ...dataOf(s), accounts, holdings };
          return { accounts, holdings, snapshots: h ? snapToday(d, h.accountId) : s.snapshots };
        });
        return () => {
          if (!removed) return;
          setState((s) => {
            const holdings = reinsert(s.holdings, removed, index);
            return { holdings, snapshots: snapToday({ ...dataOf(s), holdings }, removed.accountId) };
          });
        };
      },

      async refreshPrices() {
        const s = getState();
        const key = s.settings.finnhubKey;
        const auto = s.holdings.filter((h) => h.priceSource === 'auto' && h.symbol);
        if (!key || !auto.length) return { updated: 0, failed: [] };
        const quotes = await fetchQuotes(auto.map((h) => h.symbol!), key);
        const bySym = new Map(quotes.map((q) => [q.symbol, q]));
        const nowIso = new Date().toISOString();
        let updated = 0;
        setState((cur) => {
          const touched = new Set<string>();
          const holdings = cur.holdings.map((h) => {
            const q = h.priceSource === 'auto' && h.symbol ? bySym.get(h.symbol.toUpperCase()) : undefined;
            if (!q?.price) return h;
            updated++;
            touched.add(h.accountId);
            return { ...h, price: q.price, priceUpdatedAt: nowIso };
          });
          let d: AppData = { ...dataOf(cur), holdings };
          for (const id of touched) d = { ...d, snapshots: snapToday(d, id) };
          return { holdings, snapshots: d.snapshots, settings: { ...cur.settings, lastPriceRefresh: nowIso } };
        });
        const failed = quotes.filter((q) => !q.price).map((q) => ({ symbol: q.symbol, error: q.error ?? 'No quote' }));
        return { updated, failed };
      },

      setSettings(p) {
        setState((s) => ({ settings: { ...s.settings, ...p } }));
      },

      replaceData(d) {
        setState({ accounts: d.accounts, holdings: d.holdings, snapshots: d.snapshots, flows: d.flows ?? {}, settings: d.settings });
      },

      importBackup(raw) {
        const d = fromBackup(raw, deviceSettings(getState().settings));
        getState().replaceData(d);
      },

      loadSample() {
        const s = getState();
        const sample = sampleData();
        setState({
          accounts: [...s.accounts, ...sample.accounts],
          holdings: [...s.holdings, ...sample.holdings],
          snapshots: { ...s.snapshots, ...sample.snapshots },
        });
      },

      clearSample() {
        const d = withoutSample(dataOf(getState()));
        setState({ accounts: d.accounts, holdings: d.holdings, snapshots: d.snapshots, flows: d.flows ?? {} });
      },

      wipeDevice() {
        const { baseCurrency, locale } = getState().settings;
        setState({ ...emptyData(), settings: { baseCurrency, locale } });
      },

      resetAll() {
        const { baseCurrency, locale } = getState().settings;
        const dev = deviceSettings(getState().settings);
        // Turn sync off, or the next sync would download everything again.
        if (dev.githubBackup) dev.githubBackup = { ...dev.githubBackup, sync: false };
        setState({ ...emptyData(), settings: { ...dev, baseCurrency, locale } });
      },
    }),
    {
      name: 'networth-data',
      version: 2,
      migrate: (persisted, version) => migrate(version, persisted) as unknown as Store,
      storage: createJSONStorage(() => idbStorage),
      partialize: (s) => dataOf(s),
      onRehydrateStorage: () => () => {
        const s = useStore.getState();
        // New installs start in the device's home currency; existing data is migrated to USD.
        // Contributions are tracked from the day this version first ran.
        if (!s.settings.contributionsSince) {
          useStore.setState({ settings: { ...useStore.getState().settings, contributionsSince: today() } });
        }
        if (!s.settings.baseCurrency) {
          useStore.setState({ settings: { ...useStore.getState().settings, baseCurrency: s.accounts.length ? 'USD' : guessCurrency() } });
        }
        useStore.setState({ hydrated: true });
      },
    },
  ),
);

export const selectData = (s: Store): AppData => dataOf(s);

import { useShallow } from 'zustand/react/shallow';
/** The persisted data, re-rendering only when one of its parts changes. */
export const useData = (): AppData => useStore(useShallow(selectData));
