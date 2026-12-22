import {
  accountAllocationOn, accountCcy, accountValue, activeAccounts, allocationNow, earliestDate, round2, signed, valueOn,
  type AllocationDollars, type SeriesPoint,
} from './calc';
import { dateGrid, today } from './dates';
import { convert, identityFx, type Fx } from './fx';
import { growthSummary, type GrowthSummary } from './returns';
import { ASSET_CLASSES, isLiability, type Account, type AppData, type ISODate } from './types';

/** A year (Jan 1 – Dec 31, or to today for the current year) summed up. */
export interface YearReview {
  year: number;
  start: ISODate;
  end: ISODate;
  isCurrent: boolean;
  /** Tracking began after Jan 1: the year's numbers start from the first entry. */
  startedLate: boolean;
  netWorth: { start: number; end: number; change: number; pct: number | null };
  assets: { start: number; end: number };
  debts: { start: number; end: number };
  series: SeriesPoint[];
  high: SeriesPoint;
  low: SeriesPoint;
  /** Investment accounts only; null if there are none. */
  invest: GrowthSummary | null;
  accounts: AccountYear[];
  /** Asset with the largest gain, and the one with the largest fall. */
  best: AccountYear | null;
  worst: AccountYear | null;
  /** Sum of debt reductions (positive) and of new debt, across accounts. */
  debtPaid: number;
  debtAdded: number;
  accountsAdded: number;
  allocation: { start: AllocationDollars; end: AllocationDollars };
}

export interface AccountYear { account: Account; start: number; end: number; change: number; isNew: boolean }

/** Years with any data, newest first (always includes the current year when there is data). */
export const reviewYears = (data: AppData): number[] => {
  const first = earliestDate(data, activeAccounts(data));
  if (!first) return [];
  const now = new Date().getFullYear();
  const out: number[] = [];
  for (let y = now; y >= +first.slice(0, 4); y--) out.push(y);
  return out;
};

export function yearReview(data: AppData, year: number, fx: Fx = identityFx(), now: ISODate = today()): YearReview {
  const accounts = activeAccounts(data);
  const isCurrent = now.slice(0, 4) === String(year);
  const end: ISODate = isCurrent ? now : `${year}-12-31`;
  const jan1: ISODate = `${year}-01-01`;
  const first = earliestDate(data, accounts);
  const startedLate = !!first && first > jan1;
  const start: ISODate = startedLate ? first! : jan1;
  const live = end === today();

  const base = (a: Account, v: number, d?: ISODate) => convert(fx, v, accountCcy(a), fx.base, d);
  // Value at the start: the balance carried into the year (0 for accounts that didn't exist yet).
  const startOf = (a: Account) => base(a, valueOn(data, a.id, start), start);
  const endOf = (a: Account) => (live ? base(a, accountValue(data, a, fx)) : base(a, valueOn(data, a.id, end), end));

  const rows: AccountYear[] = [];
  let aS = 0, aE = 0, dS = 0, dE = 0, debtPaid = 0, debtAdded = 0, added = 0;
  for (const a of accounts) {
    const firstSnap = data.snapshots[a.id]?.[0]?.date;
    if (!firstSnap || firstSnap > end) continue;
    const s = startOf(a), e = endOf(a);
    const isNew = firstSnap > start;
    if (isNew) added++;
    rows.push({ account: a, start: round2(s), end: round2(e), change: round2(e - s), isNew });
    if (isLiability(a.category)) {
      dS += s; dE += e;
      if (e < s) debtPaid += s - e; else debtAdded += e - s;
    } else { aS += s; aE += e; }
  }

  const grid = dateGrid(start, end, 60);
  const series = grid.map((date, i) => {
    const last = i === grid.length - 1 && live;
    const value = accounts.reduce((sum, a) => sum + signed(a, last ? base(a, accountValue(data, a, fx)) : base(a, valueOn(data, a.id, date), date)), 0);
    return { date, value: round2(value) };
  });
  const high = series.reduce((m, p) => (p.value > m.value ? p : m), series[0]);
  const low = series.reduce((m, p) => (p.value < m.value ? p : m), series[0]);

  const inv = accounts.filter((a) => a.category === 'investment');
  const invest = inv.length ? growthSummary(data, inv, 'ALL', { fx, start, end }) : null;

  const assetsRows = rows.filter((r) => !isLiability(r.account.category) && !r.isNew);
  const best = assetsRows.filter((r) => r.change > 0).sort((x, y) => y.change - x.change)[0] ?? null;
  const worst = assetsRows.filter((r) => r.change < 0).sort((x, y) => x.change - y.change)[0] ?? null;

  const allocOn = (d: ISODate) => {
    const out: AllocationDollars = { equity: 0, fixedIncome: 0, cash: 0, alternatives: 0 };
    for (const a of inv) {
      const part = accountAllocationOn(data, a, d, fx);
      for (const c of ASSET_CLASSES) out[c] += part[c];
    }
    return out;
  };

  const nwS = aS - dS, nwE = aE - dE;
  return {
    year, start, end, isCurrent, startedLate,
    netWorth: { start: round2(nwS), end: round2(nwE), change: round2(nwE - nwS), pct: nwS !== 0 ? (nwE - nwS) / Math.abs(nwS) : null },
    assets: { start: round2(aS), end: round2(aE) },
    debts: { start: round2(dS), end: round2(dE) },
    series, high, low, invest,
    accounts: rows.sort((x, y) => Math.abs(y.change) - Math.abs(x.change)),
    best, worst,
    debtPaid: round2(debtPaid), debtAdded: round2(debtAdded), accountsAdded: added,
    allocation: { start: allocOn(start), end: live ? allocationNow(data, inv, fx) : allocOn(end) },
  };
}
