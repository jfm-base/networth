import { accountCcy, accountValue, earliestDate, round2, valueOn } from './calc';
import { daysBetween, dateGrid, rangeStart, today, type Range } from './dates';
import { convert, identityFx, type Fx } from './fx';
import type { Account, AppData, Flow, ISODate } from './types';

/**
 * Splits the change in investment accounts over a period into money put in
 * (contributions − withdrawals), the value of accounts first recorded during
 * the period, and market growth (everything else: gains, dividends, fees and
 * currency moves). The return is the Modified Dietz rate, which weights each
 * contribution by how long it was invested, close to what brokers report.
 */
export interface GrowthSummary {
  start: ISODate;
  end: ISODate;
  startValue: number;
  /** Net contributions in the period. */
  contributions: number;
  /** Value of accounts that were first recorded during the period. */
  added: number;
  growth: number;
  endValue: number;
  /** Period return, as a fraction. null when it can't be measured. */
  returnPct: number | null;
  /** Annualized return, for periods of a year or more. */
  annualized: number | null;
  /** The period starts before contributions were being recorded, so growth may include some. */
  partial: boolean;
}

export const flowsOf = (data: AppData, accountId: string): Flow[] => data.flows?.[accountId] ?? [];

export interface GrowthOptions {
  fx?: Fx;
  end?: ISODate;
  /** Single account in its own currency, starting at its first entry. */
  native?: boolean;
  /** Explicit period start (overrides the range). */
  start?: ISODate;
}

interface Item { date: ISODate; amount: number; kind: 'flow' | 'opening' }

/** Shared setup: period start and every account's start value and in-period cash flows. */
function prepare(data: AppData, accounts: Account[], range: Range, opts: GrowthOptions) {
  const { fx = identityFx(), end = today(), native = false } = opts;
  const earliest = earliestDate(data, accounts);
  let start = opts.start ?? rangeStart(range, end, earliest);
  if (native && earliest && earliest > start) start = earliest;
  const to = (a: Account, v: number, d?: ISODate) => (native ? v : convert(fx, v, accountCcy(a), fx.base, d));
  const live = end === today();
  let startValue = 0, endValue = 0;
  const items: Item[] = [];
  for (const a of accounts) {
    const first = data.snapshots[a.id]?.[0]?.date;
    if (!first || first > end) continue;
    let from = start;
    if (first <= start) startValue += to(a, valueOn(data, a.id, start), start);
    else {
      // Tracking began mid-period: its first value is money "arriving", not growth.
      items.push({ date: first, amount: to(a, data.snapshots[a.id][0].value, first), kind: 'opening' });
      from = first;
    }
    for (const f of flowsOf(data, a.id)) {
      if (f.date > from && f.date <= end) items.push({ date: f.date, amount: to(a, f.amount, f.date), kind: 'flow' });
    }
    endValue += live ? to(a, accountValue(data, a, fx)) : to(a, valueOn(data, a.id, end), end);
  }
  return { start, end, startValue, endValue, items };
}

export function growthSummary(data: AppData, accounts: Account[], range: Range, opts: GrowthOptions = {}): GrowthSummary {
  const { start, end, startValue, endValue, items } = prepare(data, accounts, range, opts);
  const contributions = items.filter((i) => i.kind === 'flow').reduce((s, i) => s + i.amount, 0);
  const added = items.filter((i) => i.kind === 'opening').reduce((s, i) => s + i.amount, 0);
  const growth = endValue - startValue - contributions - added;
  const days = daysBetween(start, end);
  let returnPct: number | null = null;
  if (days > 0) {
    const weighted = items.reduce((s, i) => s + i.amount * (daysBetween(i.date, end) / days), 0);
    const base = startValue + weighted;
    if (base > 0.005 * Math.max(1, Math.abs(endValue))) returnPct = growth / base;
  }
  const annualized = returnPct !== null && days >= 365 && returnPct > -1 ? Math.pow(1 + returnPct, 365 / days) - 1 : null;
  const since = data.settings.contributionsSince;
  return {
    start, end,
    startValue: round2(startValue), contributions: round2(contributions), added: round2(added),
    growth: round2(growth), endValue: round2(endValue),
    returnPct, annualized,
    partial: !!since && start < since,
  };
}

/** For the chart: start value plus money put in so far, on the same dates as `series`. */
export function contributedSeries(data: AppData, accounts: Account[], range: Range, opts: GrowthOptions = {}): { date: ISODate; value: number }[] {
  const { start, end, startValue, items } = prepare(data, accounts, range, opts);
  const sorted = [...items].sort((x, y) => x.date.localeCompare(y.date));
  let i = 0, acc = startValue;
  return dateGrid(start, end).map((date) => {
    while (i < sorted.length && sorted[i].date <= date) acc += sorted[i++].amount;
    return { date, value: round2(acc) };
  });
}
