import { accountCcy, accountValue, allocationOf, allocationTotal, holdingCcy, holdingsOf, round2, upsertSnapshot } from './calc';
import { today } from './dates';
import { convert, identityFx, type Fx } from './fx';
import { KNOWN_TICKERS } from './prices';
import {
  ASSET_CLASSES, SUBTYPES,
  type Account, type Allocation, type AppData, type Category, type Flow, type Holding, type HoldingSnap, type ISODate, type Snapshot,
} from './types';

/**
 * Spreadsheet format, used for both export and import (the export is the template).
 * One row per holding per date; balance-tracked accounts have one row per date with
 * no Symbol/Holding. A holdings account row with no Symbol/Holding/Shares is a
 * "total only" entry (e.g. a value backfilled from an old statement).
 * A row with only a Contribution (+ money added, − withdrawn) records a
 * contribution for an investment account on that date.
 */
export const COLUMNS = [
  'Date', 'Account', 'Institution', 'Account Type', 'Account Kind', 'Account Currency',
  'Symbol', 'Holding', 'Shares', 'Price', 'Price Currency', 'Value', 'Cost Basis',
  'Equities %', 'Fixed Income %', 'Cash %', 'Alternatives %', 'Contribution', 'Note',
] as const;
type Col = (typeof COLUMNS)[number];
type Row = Record<Col, string>;

const TYPE_LABEL: Record<Category, string> = { cash: 'Cash', investment: 'Investment', property: 'Property', credit: 'Credit Card', loan: 'Loan' };
const ALLOC_COL: Record<keyof Allocation, Col> = { equity: 'Equities %', fixedIncome: 'Fixed Income %', cash: 'Cash %', alternatives: 'Alternatives %' };

/* ---------------- CSV ---------------- */

const cell = (v: string) => (/[",\n\r;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const num = (n: number | undefined, digits = 8) => (n === undefined || !isFinite(n) ? '' : String(+n.toFixed(digits)));

export const toCSV = (rows: Row[]) =>
  [COLUMNS.join(','), ...rows.map((r) => COLUMNS.map((c) => cell(r[c] ?? '')).join(','))].join('\r\n') + '\r\n';

/** RFC 4180 parser with delimiter auto-detection (comma, semicolon or tab) and BOM handling. */
export function parseCSV(text: string): string[][] {
  text = text.replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delim = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const out: string[][] = [];
  let row: string[] = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((c) => c.trim() !== '')) out.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== '')) out.push(row);
  return out;
}

/* ---------------- Export ---------------- */

const accountCols = (a: Account) => ({
  Account: a.name, Institution: a.institution, 'Account Type': TYPE_LABEL[a.category], 'Account Kind': a.subtype, 'Account Currency': accountCcy(a),
});

const emptyRow = (): Row => Object.fromEntries(COLUMNS.map((c) => [c, ''])) as Row;

const holdingRow = (date: ISODate, a: Account, h: Pick<HoldingSnap, 'symbol' | 'name' | 'shares' | 'price' | 'currency' | 'allocation'> & { costBasis?: number }): Row => {
  const r: Row = {
    ...emptyRow(), Date: date, ...accountCols(a),
    Symbol: h.symbol ?? '', Holding: h.name, Shares: num(h.shares), Price: num(h.price),
    'Price Currency': h.currency || accountCcy(a), Value: num(round2(h.shares * h.price), 2), 'Cost Basis': num(h.costBasis, 2),
  };
  for (const c of ASSET_CLASSES) r[ALLOC_COL[c]] = num(h.allocation[c], 4);
  return r;
};

/**
 * Rows for a spreadsheet. 'current' = one dated row set for today's live state;
 * 'history' = every recorded day for every account (including today's).
 */
export function exportRows(data: AppData, mode: 'current' | 'history', fx: Fx = identityFx()): Row[] {
  const rows: Row[] = [];
  const t = today();
  for (const a of data.accounts) {
    if (mode === 'current') {
      if (a.tracking === 'holdings') {
        for (const h of holdingsOf(data, a.id)) rows.push(holdingRow(t, a, { ...h, currency: holdingCcy(h, a) }));
      } else {
        rows.push({ ...emptyRow(), Date: t, ...accountCols(a), Value: num(accountValue(data, a, fx), 2) });
      }
      continue;
    }
    for (const s of data.snapshots[a.id] ?? []) {
      if (s.holdings?.length) for (const h of s.holdings) rows.push(holdingRow(s.date, a, h));
      else rows.push({ ...emptyRow(), Date: s.date, ...accountCols(a), Value: num(s.value, 2) });
    }
    for (const f of data.flows?.[a.id] ?? []) {
      rows.push({ ...emptyRow(), Date: f.date, ...accountCols(a), Contribution: num(f.amount, 2), Note: f.note ?? '' });
    }
  }
  // Within a day and account, holdings rows come first, then contributions.
  const isFlow = (r: Row) => (r.Contribution ? 1 : 0);
  return rows.sort((x, y) => x.Date.localeCompare(y.Date) || x.Account.localeCompare(y.Account) || isFlow(x) - isFlow(y) || x.Holding.localeCompare(y.Holding));
}

/** A filled-in example showing every kind of row. */
export const templateRows = (): Row[] => {
  const d = today();
  const giro: Account = { id: '', name: 'Girokonto', institution: 'Sparkasse', category: 'cash', subtype: 'Checking', currency: 'EUR', tracking: 'balance', balance: 0, createdAt: '' };
  const depot: Account = { id: '', name: 'Depot', institution: 'Broker', category: 'investment', subtype: 'Brokerage', currency: 'EUR', tracking: 'holdings', balance: 0, createdAt: '' };
  const card: Account = { id: '', name: 'Credit Card', institution: 'Bank', category: 'credit', subtype: 'Credit Card', currency: 'EUR', tracking: 'balance', balance: 0, createdAt: '' };
  return [
    { ...emptyRow(), Date: d, ...accountCols(giro), Value: '2500.00' },
    holdingRow(d, depot, { symbol: 'VTI', name: 'Vanguard Total Stock Market ETF', shares: 10, price: 300.5, currency: 'USD', allocation: allocationOf({ equity: 100 }), costBasis: 2500 }),
    holdingRow(d, depot, { name: 'Target Date 2055 Fund', shares: 120.5, price: 42.1, currency: 'EUR', allocation: allocationOf({ equity: 90, fixedIncome: 10 }) }),
    { ...emptyRow(), Date: d, ...accountCols(depot), Contribution: '500.00', Note: 'Monthly savings' },
    { ...emptyRow(), Date: d, ...accountCols(card), Value: '350.00' },
  ];
};

/* ---------------- Import ---------------- */

export interface ImportPlan {
  data: AppData;
  createdAccounts: string[];
  updatedAccounts: string[];
  entries: number;
  /** Contributions/withdrawals recorded (they replace the app's ones for the same account and date). */
  contributions: number;
  /** Holdings accounts whose current holdings are replaced by the file's latest date. */
  replacedHoldings: string[];
  warnings: string[];
  errors: string[];
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

const parseDate = (s: string, dayFirst: boolean): ISODate | null => {
  const t = s.trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  let y: number, mo: number, d: number;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = t.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/))) { d = +m[1]; mo = +m[2]; y = +m[3]; }
  else if ((m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/))) { [d, mo] = dayFirst ? [+m[1], +m[2]] : [+m[2], +m[1]]; y = +m[3]; }
  else return null;
  if (y < 100) y += 2000;
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

const NUMERIC: Col[] = ['Shares', 'Price', 'Value', 'Cost Basis', 'Equities %', 'Fixed Income %', 'Cash %', 'Alternatives %', 'Contribution'];

/** Decide whether the file writes decimals as "1.5" or "1,5" by looking at all its numbers. */
const detectDecimal = (rows: Row[]): '.' | ',' => {
  let dot = 0, comma = 0;
  for (const r of rows) for (const c of NUMERIC) {
    const v = r[c].trim();
    if (/^-?[\d\s]*\d,\d{1,2}$|^-?\d+,\d+$/.test(v) && !v.includes('.')) comma++;
    if (/^-?\d+\.\d+$/.test(v)) dot++;
    if (/\d\.\d{3},\d/.test(v)) comma += 2;
    if (/\d,\d{3}\.\d/.test(v)) dot += 2;
  }
  return comma > dot ? ',' : '.';
};

const parseNumber = (s: string, dec: '.' | ','): number | undefined => {
  let t = s.trim().replace(/[\s'€$£¥%]/g, '').replace(/[A-Za-z]/g, '');
  if (!t) return undefined;
  t = dec === '.' ? t.replace(/,/g, '') : t.replace(/\./g, '').replace(',', '.');
  const n = Number(t);
  return isFinite(n) ? n : NaN;
};

const typeFrom = (s: string): Category | null => {
  const t = norm(s);
  if (!t) return null;
  const exact = (Object.keys(TYPE_LABEL) as Category[]).find((c) => norm(TYPE_LABEL[c]) === t || c === t);
  if (exact) return exact;
  if (/credit|card|karte/.test(t)) return 'credit';
  if (/loan|mortgage|debt|kredit|darlehen/.test(t)) return 'loan';
  if (/invest|brokerage|depot|ira|401|retire/.test(t)) return 'investment';
  if (/propert|real estate|home|house|vehicle|\bcar\b|auto/.test(t)) return 'property';
  if (/cash|bank|checking|savings|giro|konto/.test(t)) return 'cash';
  return null;
};

const uid = () => (crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

/**
 * Work out what importing `text` would do, without changing anything: rows are
 * merged into accounts matched by Account + Institution (new ones are created),
 * each date becomes a history entry, and each holdings account's latest date in
 * the file (if not older than what the app has) becomes its current holdings.
 */
export function planImport(current: AppData, text: string, fx: Fx = identityFx(), opts: { dayFirst?: boolean } = {}): ImportPlan {
  const plan: ImportPlan = { data: current, createdAccounts: [], updatedAccounts: [], entries: 0, contributions: 0, replacedHoldings: [], warnings: [], errors: [] };
  const grid = parseCSV(text);
  if (grid.length < 2) { plan.errors.push('The file has no data rows.'); return plan; }
  const header = grid[0].map((h) => norm(h));
  const idx = new Map<Col, number>();
  for (const c of COLUMNS) {
    const i = header.indexOf(norm(c));
    if (i >= 0) idx.set(c, i);
  }
  for (const req of ['Date', 'Account'] as Col[]) if (!idx.has(req)) plan.errors.push(`Missing the "${req}" column. Start from an exported file or the template.`);
  if (!idx.has('Value') && !idx.has('Shares') && !idx.has('Contribution')) plan.errors.push('Missing the "Value" column (or "Shares" and "Price").');
  if (plan.errors.length) return plan;

  const rows: (Row & { line: number })[] = grid.slice(1).map((g, i) => {
    const r = emptyRow() as Row & { line: number };
    for (const [c, j] of idx) r[c] = (g[j] ?? '').trim();
    r.line = i + 2;
    return r;
  });
  const dec = detectDecimal(rows);
  const dayFirst = opts.dayFirst ?? true;

  const d: AppData = structuredClone(current);
  const accountKey = (name: string, inst: string) => `${norm(name)}|${norm(inst)}`;
  const byKey = new Map(d.accounts.map((a) => [accountKey(a.name, a.institution), a]));

  // Group rows by account.
  const groups = new Map<string, (typeof rows)[number][]>();
  for (const r of rows) {
    if (!r.Account) { plan.errors.push(`Row ${r.line}: no account name.`); continue; }
    const k = accountKey(r.Account, r.Institution);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(r);
  }

  for (const [key, list] of groups) {
    const first = list[0];
    const isHoldingRow = (r: Row) => !!(r.Symbol || r.Holding || r.Shares);
    const hasFlow = (r: Row) => !!r.Contribution;
    /** A contribution row with nothing else on it: no value for that day. */
    const flowOnly = (r: Row) => hasFlow(r) && !isHoldingRow(r) && !r.Value && !r.Price;
    let a = byKey.get(key);
    const fileCcy = (list.find((r) => r['Account Currency'])?.['Account Currency'] || '').toUpperCase();
    if (a) {
      if (fileCcy && fileCcy !== accountCcy(a)) {
        plan.errors.push(`${a.name}: the file says ${fileCcy} but the account is in ${accountCcy(a)}. Fix the file or the account first.`);
        continue;
      }
      if (!plan.updatedAccounts.includes(a.name)) plan.updatedAccounts.push(a.name);
    } else {
      const hasHoldings = list.some(isHoldingRow);
      const cat = typeFrom(first['Account Type']) ?? (hasHoldings || list.some(hasFlow) ? 'investment' : 'cash');
      if (hasHoldings && cat !== 'investment') { plan.errors.push(`${first.Account}: has holdings rows but its type is ${first['Account Type']}. Holdings need the Investment type.`); continue; }
      const kind = SUBTYPES[cat].find((s) => norm(s) === norm(first['Account Kind'])) ?? SUBTYPES[cat][0];
      a = {
        id: uid(), name: first.Account, institution: first.Institution, category: cat, subtype: kind,
        currency: fileCcy || fx.base, tracking: hasHoldings ? 'holdings' : 'balance', balance: 0,
        createdAt: new Date().toISOString(), balanceUpdatedAt: new Date().toISOString(),
      };
      d.accounts.push(a);
      byKey.set(key, a);
      plan.createdAccounts.push(a.name);
    }
    const acct = a;
    const ccy = accountCcy(acct);

    // Group this account's rows by date.
    const byDate = new Map<ISODate, typeof list>();
    for (const r of list) {
      const date = parseDate(r.Date, dayFirst);
      if (!date) { plan.errors.push(`Row ${r.line}: can't read the date "${r.Date}". Use YYYY-MM-DD or DD.MM.YYYY.`); continue; }
      if (date > today()) { plan.errors.push(`Row ${r.line}: date ${date} is in the future.`); continue; }
      if (!byDate.has(date)) byDate.set(date, []);
      byDate.get(date)!.push(r);
    }
    const existingLatest = d.snapshots[acct.id]?.at(-1)?.date;
    const idFor = new Map<string, string>(); // keeps one id per holding across dates in this file
    const dates = [...byDate.keys()].sort();
    const lastValueDate = dates.filter((dt) => byDate.get(dt)!.some((r) => !flowOnly(r))).at(-1);
    d.flows ??= {};

    for (const date of dates) {
      const allRows = byDate.get(date)!;
      const flowRows = allRows.filter(hasFlow);
      if (flowRows.length) {
        if (acct.category !== 'investment') {
          plan.errors.push(`${acct.name}: contributions can only be recorded for investment accounts (row ${flowRows[0].line}).`);
        } else {
          const added: Flow[] = [];
          for (const r of flowRows) {
            const amt = parseNumber(r.Contribution, dec);
            if (amt === undefined || isNaN(amt) || round2(amt) === 0) { plan.errors.push(`Row ${r.line}: "Contribution" must be a non-zero number (+ added, − withdrawn).`); continue; }
            added.push({ id: uid(), accountId: acct.id, date, amount: round2(amt), source: 'manual', note: r.Note || undefined });
          }
          // The file's contributions for this day replace the app's, so re-importing an export never doubles them.
          d.flows[acct.id] = [...(d.flows[acct.id] ?? []).filter((f) => f.date !== date), ...added].sort((x, y) => x.date.localeCompare(y.date));
          plan.contributions += added.length;
        }
      }
      const dayRows = allRows.filter((r) => !flowOnly(r));
      if (!dayRows.length) continue;
      if (acct.tracking === 'balance') {
        if (dayRows.some(isHoldingRow)) { plan.errors.push(`${acct.name}: tracks a total balance, so it can't take holdings rows (row ${dayRows.find(isHoldingRow)!.line}).`); continue; }
        const v = parseNumber(dayRows.at(-1)!.Value, dec);
        if (v === undefined || isNaN(v)) { plan.errors.push(`Row ${dayRows.at(-1)!.line}: "Value" must be a number.`); continue; }
        if (dayRows.length > 1) plan.warnings.push(`${acct.name}: ${dayRows.length} rows on ${date}; the last one is used.`);
        d.snapshots[acct.id] = upsertSnapshot(d.snapshots[acct.id], { accountId: acct.id, date, value: round2(Math.abs(v)) });
        plan.entries++;
        continue;
      }
      // Holdings account.
      const holdRows = dayRows.filter(isHoldingRow);
      if (!holdRows.length) {
        const v = parseNumber(dayRows.at(-1)!.Value, dec);
        if (v === undefined || isNaN(v)) { plan.errors.push(`Row ${dayRows.at(-1)!.line}: "Value" must be a number.`); continue; }
        d.snapshots[acct.id] = upsertSnapshot(d.snapshots[acct.id], { accountId: acct.id, date, value: round2(v) });
        plan.entries++;
        continue;
      }
      const snaps: (HoldingSnap & { costBasis?: number })[] = [];
      let bad = false;
      for (const r of holdRows) {
        const symbol = r.Symbol.toUpperCase() || undefined;
        const name = r.Holding || symbol || '';
        let shares = parseNumber(r.Shares, dec), price = parseNumber(r.Price, dec);
        const value = parseNumber(r.Value, dec);
        if (shares === undefined && price === undefined && value !== undefined && !isNaN(value)) { shares = value; price = 1; }
        else if (shares !== undefined && price === undefined && value !== undefined && shares) price = value / shares;
        if (shares === undefined || price === undefined || isNaN(shares) || isNaN(price)) {
          plan.errors.push(`Row ${r.line}: needs Shares and Price (or Value).`); bad = true; continue;
        }
        const existing = d.holdings.find((h) => h.accountId === acct.id && (symbol ? h.symbol === symbol : !h.symbol && norm(h.name) === norm(name)));
        let alloc: Allocation | undefined;
        const parts = ASSET_CLASSES.map((c) => parseNumber(r[ALLOC_COL[c]], dec));
        if (parts.some((p) => p !== undefined)) {
          if (parts.some((p) => p !== undefined && (isNaN(p) || p < 0))) { plan.errors.push(`Row ${r.line}: allocation percentages must be numbers.`); bad = true; continue; }
          const raw = allocationOf(Object.fromEntries(ASSET_CLASSES.map((c, i) => [c, parts[i] ?? 0])));
          const tot = allocationTotal(raw);
          if (!tot) alloc = undefined;
          else {
            if (Math.abs(tot - 100) > 0.5) plan.warnings.push(`Row ${r.line}: allocation adds up to ${+tot.toFixed(2)}%; scaled to 100%.`);
            alloc = allocationOf(Object.fromEntries(ASSET_CLASSES.map((c) => [c, (raw[c] * 100) / tot])));
          }
        }
        alloc ??= existing?.allocation ?? (symbol && KNOWN_TICKERS[symbol] ? allocationOf(KNOWN_TICKERS[symbol].allocation) : name === 'Cash' ? allocationOf({ cash: 100 }) : allocationOf({ equity: 100 }));
        const hc = (r['Price Currency'] || ccy).toUpperCase();
        const cost = parseNumber(r['Cost Basis'], dec);
        snaps.push({
          holdingId: existing?.id ?? idFor.get(symbol ?? norm(name)) ?? uid(), symbol, name, shares, price,
          value: round2(shares * price), currency: hc !== ccy ? hc : undefined, allocation: alloc,
          costBasis: cost !== undefined && !isNaN(cost) && cost > 0 ? cost : existing?.costBasis,
        });
      }
      if (bad) continue;
      for (const sn of snaps) idFor.set(sn.symbol ?? norm(sn.name), sn.holdingId);
      const total = round2(snaps.reduce((s, h) => s + convert(fx, h.value, h.currency || ccy, ccy, date), 0));
      const snap: Snapshot = { accountId: acct.id, date, value: total, holdings: snaps.map(({ costBasis: _c, ...h }) => h) };
      d.snapshots[acct.id] = upsertSnapshot(d.snapshots[acct.id], snap);
      plan.entries++;

      // The newest date (if not older than what's in the app) defines the current holdings.
      if (date === lastValueDate && (!existingLatest || date >= existingLatest)) {
        const prev = new Map(d.holdings.filter((h) => h.accountId === acct.id).map((h) => [h.id, h]));
        const next: Holding[] = snaps.map((s) => {
          const old = prev.get(s.holdingId);
          return {
            id: s.holdingId, accountId: acct.id, symbol: s.symbol, name: s.name, shares: s.shares, price: s.price, currency: s.currency,
            priceSource: old?.priceSource ?? 'manual', priceUpdatedAt: new Date().toISOString(),
            costBasis: s.costBasis, allocation: s.allocation,
          };
        });
        d.holdings = [...d.holdings.filter((h) => h.accountId !== acct.id), ...next];
        if (prev.size) plan.replacedHoldings.push(acct.name);
      }
    }
    // Entries up to a date count as reviewed then (a spreadsheet with today's values = updated today).
    if (lastValueDate) {
      const at = lastValueDate === today() ? new Date().toISOString() : `${lastValueDate}T12:00:00.000Z`;
      if (!acct.reviewedAt || at > acct.reviewedAt) acct.reviewedAt = at;
    }
    // Balance accounts: the live balance follows the newest entry.
    if (acct.tracking === 'balance') {
      const last = d.snapshots[acct.id]?.at(-1);
      if (last) acct.balance = last.value;
    }
  }
  plan.data = d;
  return plan;
}
