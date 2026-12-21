import { dateGrid, rangeStart, today, type Range } from './dates';
import {
  ASSET_CLASSES, isLiability,
  type Account, type Allocation, type AppData, type AssetClass, type Category, type Holding,
  type HoldingSnap, type ISODate, type Snapshot,
} from './types';

export const round2 = (n: number) => Math.round(n * 100) / 100;

export const holdingValue = (h: Pick<Holding, 'shares' | 'price'>) => round2(h.shares * h.price);

export const holdingsOf = (data: AppData, accountId: string) => data.holdings.filter((h) => h.accountId === accountId);

/** Current value of an account (positive; liabilities are amounts owed). */
export const accountValue = (data: AppData, a: Account): number =>
  a.tracking === 'holdings'
    ? round2(holdingsOf(data, a.id).reduce((s, h) => s + holdingValue(h), 0))
    : a.balance;

/** Value with sign applied: liabilities count negative toward net worth. */
export const signed = (a: Account, v: number) => (isLiability(a.category) ? -v : v);

export const allocationOf = (alloc?: Partial<Allocation>): Allocation => {
  const base: Allocation = { equity: 0, fixedIncome: 0, cash: 0, alternatives: 0 };
  return { ...base, ...(alloc ?? {}) };
};

export const singleClass = (c: AssetClass): Allocation => ({ ...allocationOf(), [c]: 100 });

export const allocationTotal = (a: Allocation) => ASSET_CLASSES.reduce((s, c) => s + (a[c] || 0), 0);

export const holdingSnaps = (holdings: Holding[]): HoldingSnap[] =>
  holdings.map((h) => ({
    holdingId: h.id, symbol: h.symbol, name: h.name, shares: h.shares, price: h.price,
    value: holdingValue(h), allocation: { ...h.allocation },
  }));

/** Build today's snapshot for an account from its current state. */
export const currentSnapshot = (data: AppData, a: Account, date: ISODate = today()): Snapshot => {
  const snap: Snapshot = { accountId: a.id, date, value: accountValue(data, a) };
  if (a.tracking === 'holdings') snap.holdings = holdingSnaps(holdingsOf(data, a.id));
  return snap;
};

/** Insert or replace the snapshot for (accountId, date), keeping the list sorted. Returns a new list. */
export const upsertSnapshot = (list: Snapshot[] | undefined, snap: Snapshot): Snapshot[] => {
  const out = (list ?? []).filter((s) => s.date !== snap.date);
  out.push(snap);
  out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return out;
};

/** Index of the last snapshot with date <= d, or -1. Binary search on a sorted list. */
const lastAtOrBefore = (list: Snapshot[], d: ISODate): number => {
  let lo = 0, hi = list.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].date <= d) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
};

/** Value of an account on a date: latest snapshot on or before it (carried forward), 0 before the first. */
export const valueOn = (data: AppData, accountId: string, d: ISODate): number => {
  const list = data.snapshots[accountId];
  if (!list?.length) return 0;
  const i = lastAtOrBefore(list, d);
  return i < 0 ? 0 : list[i].value;
};

export const earliestDate = (data: AppData, accounts: Account[]): ISODate | undefined => {
  let min: ISODate | undefined;
  for (const a of accounts) {
    const first = data.snapshots[a.id]?.[0]?.date;
    if (first && (!min || first < min)) min = first;
  }
  return min;
};

export interface SeriesPoint { date: ISODate; value: number }

/**
 * Time series of the signed sum of `accounts` over a range. The last point uses
 * live current values so the chart always ends at what the list shows.
 */
export const series = (data: AppData, accounts: Account[], range: Range, end: ISODate = today(), clipToFirst = false): SeriesPoint[] => {
  const earliest = earliestDate(data, accounts);
  let start = rangeStart(range, end, earliest);
  // For a single account, don't draw the empty period before it was first recorded.
  if (clipToFirst && earliest && earliest > start) start = earliest;
  const grid = dateGrid(start, end);
  return grid.map((date, i) => {
    const last = i === grid.length - 1;
    const value = accounts.reduce(
      (s, a) => s + signed(a, last ? accountValue(data, a) : valueOn(data, a.id, date)), 0);
    return { date, value: round2(value) };
  });
};

export interface Change { amount: number; pct: number | null }
export const changeOf = (pts: SeriesPoint[]): Change => {
  if (pts.length < 2) return { amount: 0, pct: null };
  const first = pts[0].value, last = pts[pts.length - 1].value;
  const amount = round2(last - first);
  return { amount, pct: first !== 0 ? amount / Math.abs(first) : null };
};

/** Change in a single account's (unsigned) value across the range. */
export const accountChange = (data: AppData, a: Account, range: Range, end: ISODate = today()): Change => {
  const firstDate = data.snapshots[a.id]?.[0]?.date;
  let start = rangeStart(range, end, firstDate);
  if (firstDate && firstDate > start) start = firstDate; // measure from the first entry, not from $0
  const first = valueOn(data, a.id, start);
  const last = accountValue(data, a);
  const amount = round2(last - first);
  return { amount, pct: first !== 0 ? amount / Math.abs(first) : null };
};

export const activeAccounts = (data: AppData) => data.accounts.filter((a) => !a.closed);
export const byCategory = (accounts: Account[], c: Category) => accounts.filter((a) => a.category === c);

export interface Totals { assets: number; liabilities: number; netWorth: number }
export const totals = (data: AppData, accounts: Account[] = activeAccounts(data)): Totals => {
  let assets = 0, liabilities = 0;
  for (const a of accounts) {
    const v = accountValue(data, a);
    if (isLiability(a.category)) liabilities += v; else assets += v;
  }
  return { assets: round2(assets), liabilities: round2(liabilities), netWorth: round2(assets - liabilities) };
};

/* ---------------- Asset allocation (investment accounts only) ---------------- */

export type AllocationDollars = Record<AssetClass, number>;

const zeroDollars = (): AllocationDollars => ({ equity: 0, fixedIncome: 0, cash: 0, alternatives: 0 });

const addSplit = (into: AllocationDollars, value: number, alloc: Allocation) => {
  const total = allocationTotal(alloc) || 100;
  for (const c of ASSET_CLASSES) into[c] += (value * (alloc[c] || 0)) / total;
};

/** Current dollars per asset class across the given investment accounts. */
export const allocationNow = (data: AppData, accounts: Account[]): AllocationDollars => {
  const out = zeroDollars();
  for (const a of accounts) {
    if (a.category !== 'investment') continue;
    if (a.tracking === 'holdings') {
      for (const h of holdingsOf(data, a.id)) addSplit(out, holdingValue(h), h.allocation);
    } else {
      addSplit(out, a.balance, allocationOf(a.allocation ?? { equity: 100 }));
    }
  }
  return out;
};

/**
 * Dollars per class for one account on a date, from its snapshots. Uses the mix
 * from the latest snapshot on/before the date that has holdings (or the first
 * one after it, for backfilled balance-only history), scaled to that day's value.
 */
export const accountAllocationOn = (data: AppData, a: Account, d: ISODate): AllocationDollars => {
  const out = zeroDollars();
  const list = data.snapshots[a.id] ?? [];
  const value = valueOn(data, a.id, d);
  if (!value) return out;
  if (a.tracking !== 'holdings') {
    addSplit(out, value, allocationOf(a.allocation ?? { equity: 100 }));
    return out;
  }
  const i = lastAtOrBefore(list, d);
  let mixSource: Snapshot | undefined;
  for (let j = i; j >= 0; j--) if (list[j].holdings?.length) { mixSource = list[j]; break; }
  if (!mixSource) mixSource = list.find((s) => s.holdings?.length);
  if (!mixSource?.holdings) {
    // No holdings history at all: fall back to current holdings' mix.
    const cur = allocationNow(data, [a]);
    const t = ASSET_CLASSES.reduce((s, c) => s + cur[c], 0);
    if (t) for (const c of ASSET_CLASSES) out[c] = (value * cur[c]) / t;
    return out;
  }
  const mix = zeroDollars();
  for (const h of mixSource.holdings) addSplit(mix, h.value, h.allocation);
  const t = ASSET_CLASSES.reduce((s, c) => s + mix[c], 0);
  if (t) for (const c of ASSET_CLASSES) out[c] = (value * mix[c]) / t;
  return out;
};

export interface AllocationPoint { date: ISODate; dollars: AllocationDollars; total: number }

/** Allocation over time at monthly-ish steps (end of each grid step), last point = live. */
export const allocationSeries = (data: AppData, accounts: Account[], range: Range, end: ISODate = today()): AllocationPoint[] => {
  const inv = accounts.filter((a) => a.category === 'investment');
  const start = rangeStart(range, end, earliestDate(data, inv));
  const grid = dateGrid(start, end, 12);
  return grid.map((date, i) => {
    const dollars = i === grid.length - 1 ? allocationNow(data, inv) : zeroDollars();
    if (i !== grid.length - 1) {
      for (const a of inv) {
        const part = accountAllocationOn(data, a, date);
        for (const c of ASSET_CLASSES) dollars[c] += part[c];
      }
    }
    const total = ASSET_CLASSES.reduce((s, c) => s + dollars[c], 0);
    return { date, dollars, total };
  });
};

export interface AggregatedHolding {
  key: string; symbol?: string; name: string; shares: number; value: number; price: number;
  accounts: string[]; allocation: Allocation;
}

/** Holdings merged across accounts by ticker (or name when there is no ticker). */
export const aggregateHoldings = (data: AppData, accounts: Account[]): AggregatedHolding[] => {
  const ids = new Set(accounts.filter((a) => a.category === 'investment').map((a) => a.id));
  const map = new Map<string, AggregatedHolding>();
  for (const h of data.holdings) {
    if (!ids.has(h.accountId)) continue;
    const key = (h.symbol || h.name).toUpperCase();
    const acct = data.accounts.find((a) => a.id === h.accountId)?.name ?? '';
    const cur = map.get(key);
    const v = holdingValue(h);
    if (cur) {
      cur.shares += h.shares; cur.value += v;
      if (!cur.accounts.includes(acct)) cur.accounts.push(acct);
    } else {
      map.set(key, { key, symbol: h.symbol, name: h.name, shares: h.shares, value: v, price: h.price, accounts: [acct], allocation: h.allocation });
    }
  }
  return [...map.values()].sort((a, b) => b.value - a.value);
};
