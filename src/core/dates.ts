import { getLocale } from './format';
import type { ISODate } from './types';

const pad = (n: number) => String(n).padStart(2, '0');

export const toISODate = (d: Date): ISODate => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const today = (): ISODate => toISODate(new Date());

export const parseISODate = (s: ISODate): Date => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export const addDays = (s: ISODate, n: number): ISODate => {
  const d = parseISODate(s);
  d.setDate(d.getDate() + n);
  return toISODate(d);
};

export const daysBetween = (a: ISODate, b: ISODate): number =>
  Math.round((parseISODate(b).getTime() - parseISODate(a).getTime()) / 86400000);

export type Range = '1M' | '3M' | '6M' | 'YTD' | '1Y' | 'ALL';
export const RANGES: Range[] = ['1M', '3M', '6M', 'YTD', '1Y', 'ALL'];

export const RANGE_LABEL: Record<Range, string> = {
  '1M': '1 month',
  '3M': '3 months',
  '6M': '6 months',
  YTD: 'year to date',
  '1Y': '1 year',
  ALL: 'all time',
};

/** Start date of a range ending at `end`. ALL returns `earliest` (or end if no data). */
export const rangeStart = (range: Range, end: ISODate, earliest?: ISODate): ISODate => {
  const d = parseISODate(end);
  switch (range) {
    case '1M': d.setMonth(d.getMonth() - 1); break;
    case '3M': d.setMonth(d.getMonth() - 3); break;
    case '6M': d.setMonth(d.getMonth() - 6); break;
    case 'YTD': return `${d.getFullYear()}-01-01`;
    case '1Y': d.setFullYear(d.getFullYear() - 1); break;
    case 'ALL': return earliest && earliest < end ? earliest : end;
  }
  return toISODate(d);
};

/** Dates from start to end inclusive, stepping so there are at most ~maxPoints (always includes end). */
export const dateGrid = (start: ISODate, end: ISODate, maxPoints = 240): ISODate[] => {
  const total = Math.max(0, daysBetween(start, end));
  const step = Math.max(1, Math.ceil(total / maxPoints));
  const out: ISODate[] = [];
  for (let i = 0; i <= total; i += step) out.push(addDays(start, i));
  if (out[out.length - 1] !== end) out.push(end);
  return out;
};

const dtf = new Map<string, Intl.DateTimeFormat>();
const fmt = (key: string, opts: Intl.DateTimeFormatOptions) => {
  const k = `${getLocale() ?? ''}|${key}`;
  let f = dtf.get(k);
  if (!f) { f = new Intl.DateTimeFormat(getLocale(), opts); dtf.set(k, f); }
  return f;
};
/** e.g. "Dec 21, 2026" (en-US) or "21. Dez. 2026" (de-DE). */
export const formatDate = (s: ISODate, withYear = true): string =>
  fmt(withYear ? 'dmy' : 'dm', withYear ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' }).format(parseISODate(s));
/** e.g. "Dec 2026" / "Dez. 2026". */
export const formatMonth = (s: ISODate): string => fmt('my', { month: 'short', year: 'numeric' }).format(parseISODate(s));

export const timeAgo = (iso?: string): string => {
  if (!iso) return 'never';
  const secs = (Date.now() - new Date(iso).getTime()) / 1000;
  if (secs < 60) return 'just now';
  const units: [number, string][] = [[31536000, 'year'], [2592000, 'month'], [86400, 'day'], [3600, 'hour'], [60, 'minute']];
  for (const [s, name] of units) {
    const n = Math.floor(secs / s);
    if (n >= 1) return `${n} ${name}${n > 1 ? 's' : ''} ago`;
  }
  return 'just now';
};
