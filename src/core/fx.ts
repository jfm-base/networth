import type { ISODate } from './types';

/**
 * Exchange rates. The table holds, per currency, a sorted list of dates and the
 * number of units of that currency per 1 EUR on each date (ECB reference rates,
 * published on business days). A conversion on any date uses the latest rate on
 * or before it, so weekends and holidays carry the previous rate forward.
 */
export interface RateSeries { dates: ISODate[]; values: number[] }
export type RateTable = Record<string, RateSeries>;

export interface Fx {
  /** The reporting currency everything is totalled in. */
  base: string;
  /** Multiply an amount in `from` by this to get `to`. Uses the latest rate when no date is given. */
  rate(from: string, to: string, date?: ISODate): number;
}

export const convert = (fx: Fx, amount: number, from: string, to: string = fx.base, date?: ISODate) =>
  from === to || amount === 0 ? amount : amount * fx.rate(from, to, date);

/** No conversion at all (single-currency use and tests). */
export const identityFx = (base = 'USD'): Fx => ({ base, rate: () => 1 });

const perEur = (table: RateTable, ccy: string, date?: ISODate): number | undefined => {
  if (ccy === 'EUR') return 1;
  const s = table[ccy];
  if (!s?.dates.length) return undefined;
  if (!date) return s.values[s.values.length - 1];
  let lo = 0, hi = s.dates.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (s.dates[mid] <= date) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  // Before the first known rate: use the earliest one rather than nothing.
  return s.values[ans < 0 ? 0 : ans];
};

export const makeFx = (base: string, table: RateTable): Fx => ({
  base,
  rate(from, to, date) {
    if (from === to) return 1;
    const f = perEur(table, from, date), t = perEur(table, to, date);
    // Unknown rate (not loaded yet / offline): fall back to 1:1; the UI warns via missingCurrencies.
    if (!f || !t) return 1;
    return t / f;
  },
});

export const missingCurrencies = (table: RateTable, needed: string[]) =>
  needed.filter((c) => c !== 'EUR' && !table[c]?.dates.length);

/** Merge a Frankfurter time-series response ({ rates: { date: { CCY: n } } }) into a table. */
export const mergeRates = (table: RateTable, rates: Record<string, Record<string, number>>): RateTable => {
  const byCcy = new Map<string, Map<string, number>>();
  for (const [ccy, s] of Object.entries(table)) byCcy.set(ccy, new Map(s.dates.map((d, i) => [d, s.values[i]])));
  for (const [date, row] of Object.entries(rates)) {
    for (const [ccy, v] of Object.entries(row)) {
      if (!(v > 0)) continue;
      if (!byCcy.has(ccy)) byCcy.set(ccy, new Map());
      byCcy.get(ccy)!.set(date, v);
    }
  }
  const out: RateTable = {};
  for (const [ccy, m] of byCcy) {
    const dates = [...m.keys()].sort();
    out[ccy] = { dates, values: dates.map((d) => m.get(d)!) };
  }
  return out;
};

const HOSTS = ['https://api.frankfurter.dev/v1', 'https://api.frankfurter.app'];

/** Fetch daily EUR-based rates for `symbols` from `from` to today. Free, no key; ECB data. */
export async function fetchRates(symbols: string[], from: ISODate): Promise<Record<string, Record<string, number>>> {
  const list = symbols.filter((s) => s !== 'EUR');
  if (!list.length) return {};
  let lastErr = 'Could not load exchange rates';
  for (const host of HOSTS) {
    try {
      const r = await fetch(`${host}/${from}..?base=EUR&symbols=${list.join(',')}`);
      if (!r.ok) { lastErr = `Exchange rate service returned ${r.status}`; continue; }
      const j = await r.json();
      if (j && typeof j.rates === 'object') return j.rates;
      lastErr = 'Unexpected exchange rate response';
    } catch {
      lastErr = 'Could not reach the exchange rate service';
    }
  }
  throw new Error(lastErr);
}
