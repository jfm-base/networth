import { describe, expect, it } from 'vitest';
import { accountValue, allocationNow, series, totals } from './calc';
import { parseNum } from './format';
import { convert, makeFx, mergeRates, missingCurrencies } from './fx';
import { fromBackup, migrate } from './io';
import type { AppData } from './types';

// 1 EUR = 1.10 USD in January, 1.20 USD from February.
const table = mergeRates({}, {
  '2026-01-02': { USD: 1.1, GBP: 0.85 },
  '2026-02-02': { USD: 1.2, GBP: 0.9 },
});

describe('exchange rates', () => {
  it('converts via EUR using the rate in force on a date', () => {
    const fx = makeFx('EUR', table);
    expect(convert(fx, 110, 'USD', 'EUR', '2026-01-15')).toBeCloseTo(100);
    expect(convert(fx, 120, 'USD', 'EUR', '2026-02-07')).toBeCloseTo(100); // weekend carries Friday-ish rate forward
    expect(convert(fx, 100, 'EUR', 'USD')).toBeCloseTo(120); // latest
    expect(convert(fx, 85, 'GBP', 'USD', '2026-01-20')).toBeCloseTo(110);
    expect(convert(fx, 50, 'USD', 'USD')).toBe(50);
  });
  it('reports currencies that have no rates yet', () => {
    expect(missingCurrencies(table, ['EUR', 'USD', 'CHF'])).toEqual(['CHF']);
  });
});

const data = (): AppData => ({
  settings: {},
  accounts: [
    { id: 'giro', name: 'Girokonto', institution: 'Sparkasse', category: 'cash', subtype: 'Checking', currency: 'EUR', tracking: 'balance', balance: 1000, createdAt: '' },
    { id: 'chk', name: 'Checking', institution: 'Chase', category: 'cash', subtype: 'Checking', currency: 'USD', tracking: 'balance', balance: 1200, createdAt: '' },
    { id: 'depot', name: 'Depot', institution: 'Broker', category: 'investment', subtype: 'Brokerage', currency: 'EUR', tracking: 'holdings', balance: 0, createdAt: '' },
    { id: 'cc', name: 'Card', institution: 'Chase', category: 'credit', subtype: 'Credit Card', currency: 'USD', tracking: 'balance', balance: 240, createdAt: '' },
  ],
  holdings: [
    // A USD-priced ETF held in a EUR account, and a EUR-priced fund.
    { id: 'h1', accountId: 'depot', symbol: 'VTI', name: 'VTI', shares: 2, price: 300, currency: 'USD', priceSource: 'manual', allocation: { equity: 100, fixedIncome: 0, cash: 0, alternatives: 0 } },
    { id: 'h2', accountId: 'depot', name: 'Euro Bond Fund', shares: 10, price: 50, priceSource: 'manual', allocation: { equity: 0, fixedIncome: 100, cash: 0, alternatives: 0 } },
  ],
  snapshots: {
    giro: [{ accountId: 'giro', date: '2026-01-10', value: 1000 }],
    chk: [{ accountId: 'chk', date: '2026-01-10', value: 1100 }, { accountId: 'chk', date: '2026-02-10', value: 1200 }],
  },
});

describe('multi-currency totals', () => {
  const fx = makeFx('EUR', table);
  it('values a holdings account in its own currency, converting foreign-priced holdings', () => {
    const d = data();
    expect(accountValue(d, d.accounts[2], fx)).toBeCloseTo(600 / 1.2 + 500); // 500 + 500
  });
  it('totals in the reporting currency', () => {
    const t = totals(data(), undefined, fx);
    expect(t.assets).toBeCloseTo(1000 + 1000 + 1000);
    expect(t.liabilities).toBeCloseTo(200);
    expect(t.netWorth).toBeCloseTo(2800);
  });
  it("converts history at each date's rate", () => {
    const d = data();
    const s = series(d, [d.accounts[0], d.accounts[1]], 'ALL', { fx, end: '2026-02-15' });
    expect(s[0].date).toBe('2026-01-10');
    expect(s[0].value).toBeCloseTo(1000 + 1100 / 1.1); // 2000
    expect(s[s.length - 1].value).toBeCloseTo(1000 + 1200 / 1.2); // 2000
  });
  it('switching the reporting currency re-expresses everything', () => {
    const usd = makeFx('USD', table);
    expect(totals(data(), undefined, usd).netWorth).toBeCloseTo(2800 * 1.2);
    const a = allocationNow(data(), data().accounts, usd);
    expect(a.equity).toBeCloseTo(600);
    expect(a.fixedIncome).toBeCloseTo(600);
  });
});

describe('number entry', () => {
  it('reads both US and German styles', () => {
    expect(parseNum('1,234.56', '.')).toBe(1234.56);
    expect(parseNum('1.234,56', ',')).toBe(1234.56);
    expect(parseNum('1234,5', ',')).toBe(1234.5);
    expect(parseNum('0,5', '.')).toBe(0.5);
    expect(parseNum('1.234', ',')).toBe(1234);
    expect(parseNum('1.234', '.')).toBe(1.234);
    expect(parseNum('€ 12 345,00', ',')).toBe(12345);
    expect(parseNum("1'234.50", '.')).toBe(1234.5);
    expect(parseNum('abc', '.')).toBeNaN();
  });
});

describe('migration', () => {
  it('marks pre-currency data as US dollars', () => {
    const old = { accounts: [{ id: 'a', name: 'x' }], holdings: [], snapshots: {}, settings: {} };
    const m = migrate(1, old);
    expect(m.accounts[0].currency).toBe('USD');
    expect(m.settings.baseCurrency).toBe('USD');
    const restored = fromBackup({ app: 'networth-tracker', schemaVersion: 1, exportedAt: '', data: old });
    expect(restored.accounts[0].currency).toBe('USD');
  });
});
