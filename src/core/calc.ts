import { dateGrid, rangeStart, today, type Range } from './dates';
import { convert, identityFx, type Fx } from './fx';
import {
  ASSET_CLASSES, isLiability,
  type Account, type Allocation, type AppData, type AssetClass, type Category, type Holding,
  type HoldingSnap, type ISODate, type Snapshot,
} from './types';

/*
 * Currency model
 * - Every account has a currency; its balance, snapshots and history are in it ("native").
 * - A holding is priced in its own currency if set, else the account's.
 * - Totals across accounts (net worth, groups, allocation) are converted into
 *   fx.base. Historical points convert at that day's rate, so past net worth
 *   reads as it was worth in the reporting currency at the time.
 */

export const round2 = (n: number) => Math.round(n * 100) / 100;

export const accountCcy = (a: Pick<Account, 'currency'>) => a.currency || 'USD';
export const holdingCcy = (h: Pick<Holding, 'currency'>, a: Pick<Account, 'currency'>) => h.currency || accountCcy(a);

/** Value of a holding in its own currency. */
export const holdingValue = (h: Pick<Holding, 'shares' | 'price'>) => round2(h.shares * h.price);

export const holdingsOf = (data: AppData, accountId: string) => data.holdings.filter((h) => h.accountId === accountId);

/** Current value of an account in its own currency (positive; liabilities are amounts owed). */
export const accountValue = (data: AppData, a: Account, fx: Fx = identityFx()): number =>
  a.tracking === 'holdings'
    ? round2(holdingsOf(data, a.id).reduce((s, h) => s + convert(fx, holdingValue(h), holdingCcy(h, a), accountCcy(a)), 0))
    : a.balance;

/** Current value of an account in the reporting currency. */
export const accountValueBase = (data: AppData, a: Account, fx: Fx): number =>
  round2(convert(fx, accountValue(data, a, fx), accountCcy(a), fx.base));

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
    value: holdingValue(h), currency: h.currency, allocation: { ...h.allocation },
  }));

/** Build today's snapshot for an account from its current state. */
export const currentSnapshot = (data: AppData, a: Account, fx: Fx = identityFx(), date: ISODate = today()): Snapshot => {
  const snap: Snapshot = { accountId: a.id, date, value: accountValue(data, a, fx) };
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

/** Value of an account on a date in its own currency: latest snapshot on or before it, 0 before the first. */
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

export interface SeriesOptions {
  fx?: Fx;
  end?: ISODate;
  /** For a single account: don't draw the empty period before it was first recorded. */
  clipToFirst?: boolean;
  /** Keep values in the accounts' own currency (only meaningful for one account). */
  native?: boolean;
}

/**
 * Time series of the signed sum of `accounts` over a range, in the reporting
 * currency (or native). The last point uses live values so the chart always ends
 * at what the list shows.
 */
export const series = (data: AppData, accounts: Account[], range: Range, opts: SeriesOptions = {}): SeriesPoint[] => {
  const { fx = identityFx(), end = today(), clipToFirst = false, native = false } = opts;
  const earliest = earliestDate(data, accounts);
  let start = rangeStart(range, end, earliest);
  if (clipToFirst && earliest && earliest > start) start = earliest;
  const grid = dateGrid(start, end);
  return grid.map((date, i) => {
    const last = i === grid.length - 1;
    const value = accounts.reduce((s, a) => {
      const v = last ? accountValue(data, a, fx) : valueOn(data, a.id, date);
      return s + signed(a, native ? v : convert(fx, v, accountCcy(a), fx.base, last ? undefined : date));
    }, 0);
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

/** Change in a single account's (unsigned) value across the range, in its own currency. */
export const accountChange = (data: AppData, a: Account, range: Range, fx: Fx = identityFx(), end: ISODate = today()): Change => {
  const firstDate = data.snapshots[a.id]?.[0]?.date;
  let start = rangeStart(range, end, firstDate);
  if (firstDate && firstDate > start) start = firstDate; // measure from the first entry, not from 0
  const first = valueOn(data, a.id, start);
  const last = accountValue(data, a, fx);
  const amount = round2(last - first);
  return { amount, pct: first !== 0 ? amount / Math.abs(first) : null };
};

export const activeAccounts = (data: AppData) => data.accounts.filter((a) => !a.closed);
export const byCategory = (accounts: Account[], c: Category) => accounts.filter((a) => a.category === c);

export interface Totals { assets: number; liabilities: number; netWorth: number }
/** Current totals in the reporting currency. */
export const totals = (data: AppData, accounts: Account[] = activeAccounts(data), fx: Fx = identityFx()): Totals => {
  let assets = 0, liabilities = 0;
  for (const a of accounts) {
    const v = accountValueBase(data, a, fx);
    if (isLiability(a.category)) liabilities += v; else assets += v;
  }
  return { assets: round2(assets), liabilities: round2(liabilities), netWorth: round2(assets - liabilities) };
};

/* ---------------- Asset allocation (investment accounts only) ---------------- */

/** Amount per asset class, in one currency. */
export type AllocationDollars = Record<AssetClass, number>;

const zeroDollars = (): AllocationDollars => ({ equity: 0, fixedIncome: 0, cash: 0, alternatives: 0 });

const addSplit = (into: AllocationDollars, value: number, alloc: Allocation) => {
  const total = allocationTotal(alloc) || 100;
  for (const c of ASSET_CLASSES) into[c] += (value * (alloc[c] || 0)) / total;
};

/** Current amount per asset class across the given investment accounts, in `target` (default: reporting currency). */
export const allocationNow = (data: AppData, accounts: Account[], fx: Fx = identityFx(), target: string = fx.base): AllocationDollars => {
  const out = zeroDollars();
  for (const a of accounts) {
    if (a.category !== 'investment') continue;
    if (a.tracking === 'holdings') {
      for (const h of holdingsOf(data, a.id)) addSplit(out, convert(fx, holdingValue(h), holdingCcy(h, a), target), h.allocation);
    } else {
      addSplit(out, convert(fx, a.balance, accountCcy(a), target), allocationOf(a.allocation ?? { equity: 100 }));
    }
  }
  return out;
};

/**
 * Amount per class for one account on a date, in the reporting currency. Uses the
 * mix from the latest snapshot on/before the date that has holdings (or the first
 * one after it, for backfilled balance-only history), scaled to that day's value.
 */
export const accountAllocationOn = (data: AppData, a: Account, d: ISODate, fx: Fx = identityFx()): AllocationDollars => {
  const out = zeroDollars();
  const list = data.snapshots[a.id] ?? [];
  const value = convert(fx, valueOn(data, a.id, d), accountCcy(a), fx.base, d);
  if (!value) return out;
  if (a.tracking !== 'holdings') {
    addSplit(out, value, allocationOf(a.allocation ?? { equity: 100 }));
    return out;
  }
  const i = lastAtOrBefore(list, d);
  let mixSource: Snapshot | undefined;
  for (let j = i; j >= 0; j--) if (list[j].holdings?.length) { mixSource = list[j]; break; }
  if (!mixSource) mixSource = list.find((s) => s.holdings?.length);
  const mix = zeroDollars();
  if (!mixSource?.holdings) {
    // No holdings history at all: fall back to current holdings' mix.
    Object.assign(mix, allocationNow(data, [a], fx));
  } else {
    for (const h of mixSource.holdings) addSplit(mix, convert(fx, h.value, h.currency || accountCcy(a), fx.base, d), h.allocation);
  }
  const t = ASSET_CLASSES.reduce((s, c) => s + mix[c], 0);
  if (t) for (const c of ASSET_CLASSES) out[c] = (value * mix[c]) / t;
  return out;
};

export interface AllocationPoint { date: ISODate; dollars: AllocationDollars; total: number }

/** Allocation over time at monthly-ish steps (end of each grid step), last point = live. */
export const allocationSeries = (data: AppData, accounts: Account[], range: Range, fx: Fx = identityFx(), end: ISODate = today()): AllocationPoint[] => {
  const inv = accounts.filter((a) => a.category === 'investment');
  const start = rangeStart(range, end, earliestDate(data, inv));
  const grid = dateGrid(start, end, 36);
  return grid.map((date, i) => {
    const dollars = i === grid.length - 1 ? allocationNow(data, inv, fx) : zeroDollars();
    if (i !== grid.length - 1) {
      for (const a of inv) {
        const part = accountAllocationOn(data, a, date, fx);
        for (const c of ASSET_CLASSES) dollars[c] += part[c];
      }
    }
    const total = ASSET_CLASSES.reduce((s, c) => s + dollars[c], 0);
    return { date, dollars, total };
  });
};

export interface AggregatedHolding {
  key: string; symbol?: string; name: string; shares: number;
  /** In the reporting currency. */
  value: number;
  /** Price in the holding's own currency. */
  price: number; currency: string;
  accounts: string[]; allocation: Allocation;
}

/** Holdings merged across accounts by ticker (or name when there is no ticker); values in the reporting currency. */
export const aggregateHoldings = (data: AppData, accounts: Account[], fx: Fx = identityFx()): AggregatedHolding[] => {
  const byId = new Map(accounts.filter((a) => a.category === 'investment').map((a) => [a.id, a]));
  const map = new Map<string, AggregatedHolding>();
  for (const h of data.holdings) {
    const a = byId.get(h.accountId);
    if (!a) continue;
    const ccy = holdingCcy(h, a);
    const key = `${(h.symbol || h.name).toUpperCase()}|${ccy}`;
    const v = convert(fx, holdingValue(h), ccy, fx.base);
    const cur = map.get(key);
    if (cur) {
      cur.shares += h.shares; cur.value += v;
      if (!cur.accounts.includes(a.name)) cur.accounts.push(a.name);
    } else {
      map.set(key, { key, symbol: h.symbol, name: h.name, shares: h.shares, value: v, price: h.price, currency: ccy, accounts: [a.name], allocation: h.allocation });
    }
  }
  return [...map.values()].sort((a, b) => b.value - a.value);
};

/** Every currency the data uses (accounts and holdings) plus the reporting currency. */
export const currenciesInUse = (data: AppData, base: string): string[] => {
  const s = new Set<string>([base]);
  const byId = new Map(data.accounts.map((a) => [a.id, a]));
  for (const a of data.accounts) s.add(accountCcy(a));
  for (const h of data.holdings) { const a = byId.get(h.accountId); if (a) s.add(holdingCcy(h, a)); }
  const plan = data.settings.retirement;
  if (plan) { s.add(plan.currency); if (plan.ss.enabled) s.add('USD'); }
  return [...s];
};

/* ---------------- Target allocation ---------------- */

export interface DriftRow {
  cls: AssetClass;
  current: number;     // amount
  currentPct: number;  // 0–100
  targetPct: number;   // 0–100
  drift: number;       // percentage points, current − target
  /** Buy (+) or sell (−) to reach the target. */
  trade: number;
}

/**
 * How far `dollars` is from `target`, and the trades that fix it. With `newMoney`,
 * the amount is split across underweight classes only, so nothing is sold.
 */
export const rebalance = (dollars: AllocationDollars, target: Allocation, newMoney = 0): DriftRow[] => {
  const tTotal = allocationTotal(target) || 100;
  const total = ASSET_CLASSES.reduce((s, c) => s + dollars[c], 0);
  const after = total + newMoney;
  const goal = (c: AssetClass) => ((target[c] || 0) / tTotal) * after;
  let trades: Record<AssetClass, number>;
  if (newMoney > 0) {
    const need = Object.fromEntries(ASSET_CLASSES.map((c) => [c, Math.max(0, goal(c) - dollars[c])])) as Record<AssetClass, number>;
    const sum = ASSET_CLASSES.reduce((s, c) => s + need[c], 0);
    trades = Object.fromEntries(ASSET_CLASSES.map((c) => [c, sum ? (need[c] * newMoney) / sum : 0])) as Record<AssetClass, number>;
  } else {
    trades = Object.fromEntries(ASSET_CLASSES.map((c) => [c, goal(c) - dollars[c]])) as Record<AssetClass, number>;
  }
  return ASSET_CLASSES.map((c) => {
    const currentPct = total ? (dollars[c] / total) * 100 : 0;
    const targetPct = ((target[c] || 0) / tTotal) * 100;
    return { cls: c, current: dollars[c], currentPct, targetPct, drift: currentPct - targetPct, trade: round2(trades[c]) };
  });
};
