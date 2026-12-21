import { rebalance } from './calc';
import { describe, expect, it } from 'vitest';
import {
  accountAllocationOn, accountValue, allocationNow, changeOf, series, totals, upsertSnapshot, valueOn,
} from './calc';
import { dateGrid, rangeStart } from './dates';
import { fromBackup, toBackup } from './io';
import { sampleData, withoutSample } from './sample';
import type { AppData } from './types';

/**
 * Parity fixture: small, hand-checkable data with known answers. A port of the
 * core (e.g. to Swift) should reproduce these numbers exactly.
 */
const fixture = (): AppData => ({
  settings: {},
  accounts: [
    { id: 'chk', name: 'Checking', institution: 'Chase', category: 'cash', subtype: 'Checking', currency: 'USD', tracking: 'balance', balance: 5000, createdAt: '' },
    { id: 'ira', name: 'Roth IRA', institution: 'Schwab', category: 'investment', subtype: 'Roth IRA', currency: 'USD', tracking: 'holdings', balance: 0, createdAt: '' },
    { id: '401k', name: '401k', institution: 'Fidelity', category: 'investment', subtype: '401(k)', currency: 'USD', tracking: 'balance', balance: 10000, allocation: { equity: 80, fixedIncome: 20, cash: 0, alternatives: 0 }, createdAt: '' },
    { id: 'cc', name: 'Card', institution: 'Chase', category: 'credit', subtype: 'Credit Card', currency: 'USD', tracking: 'balance', balance: 1000, createdAt: '' },
  ],
  holdings: [
    { id: 'h1', accountId: 'ira', symbol: 'VTI', name: 'VTI', shares: 10, price: 300, priceSource: 'auto', allocation: { equity: 100, fixedIncome: 0, cash: 0, alternatives: 0 } },
    { id: 'h2', accountId: 'ira', symbol: 'BND', name: 'BND', shares: 20, price: 50, priceSource: 'auto', allocation: { equity: 0, fixedIncome: 100, cash: 0, alternatives: 0 } },
    { id: 'h3', accountId: 'ira', name: 'Target 2055', shares: 100, price: 20, priceSource: 'manual', allocation: { equity: 90, fixedIncome: 10, cash: 0, alternatives: 0 } },
  ],
  snapshots: {
    chk: [{ accountId: 'chk', date: '2026-01-01', value: 4000 }, { accountId: 'chk', date: '2026-02-01', value: 5000 }],
    ira: [{ accountId: 'ira', date: '2026-01-15', value: 5000 }],
    '401k': [{ accountId: '401k', date: '2026-01-01', value: 9000 }, { accountId: '401k', date: '2026-02-01', value: 10000 }],
    cc: [{ accountId: 'cc', date: '2026-01-01', value: 500 }, { accountId: 'cc', date: '2026-02-01', value: 1000 }],
  },
});

describe('values', () => {
  it('holdings accounts sum shares x price', () => {
    const d = fixture();
    expect(accountValue(d, d.accounts[1])).toBe(3000 + 1000 + 2000);
  });
  it('totals subtract liabilities', () => {
    expect(totals(fixture())).toEqual({ assets: 21000, liabilities: 1000, netWorth: 20000 });
  });
  it('carries the last known value forward and is 0 before the first entry', () => {
    const d = fixture();
    expect(valueOn(d, 'chk', '2025-12-31')).toBe(0);
    expect(valueOn(d, 'chk', '2026-01-20')).toBe(4000);
    expect(valueOn(d, 'chk', '2026-03-01')).toBe(5000);
  });
  it('upsert replaces same-day entries and keeps order', () => {
    let l = upsertSnapshot([], { accountId: 'a', date: '2026-02-01', value: 1 });
    l = upsertSnapshot(l, { accountId: 'a', date: '2026-01-01', value: 2 });
    l = upsertSnapshot(l, { accountId: 'a', date: '2026-02-01', value: 3 });
    expect(l.map((s) => [s.date, s.value])).toEqual([['2026-01-01', 2], ['2026-02-01', 3]]);
  });
});

describe('series', () => {
  it('net worth over time, ending at live values', () => {
    const d = fixture();
    const s = series(d, d.accounts, 'ALL', { end: '2026-02-10' });
    expect(s[0]).toEqual({ date: '2026-01-01', value: 4000 + 9000 - 500 });
    const jan20 = s.find((p) => p.date === '2026-01-20')!;
    expect(jan20.value).toBe(4000 + 5000 + 9000 - 500);
    expect(s[s.length - 1]).toEqual({ date: '2026-02-10', value: 20000 });
    expect(changeOf(s).amount).toBe(20000 - 12500);
  });
  it('ranges and grids', () => {
    expect(rangeStart('1M', '2026-03-31')).toBe('2026-03-03'); // JS month rollover: Feb 31 -> Mar 3
    expect(rangeStart('YTD', '2026-07-04')).toBe('2026-01-01');
    const g = dateGrid('2026-01-01', '2026-12-31', 12);
    expect(g[0]).toBe('2026-01-01');
    expect(g[g.length - 1]).toBe('2026-12-31');
    expect(g.length).toBeLessThanOrEqual(14);
  });
});

describe('allocation', () => {
  it('splits holdings by percentage; balance accounts use their own mix', () => {
    const d = fixture();
    const inv = d.accounts.filter((a) => a.category === 'investment');
    const a = allocationNow(d, inv);
    // IRA: VTI 3000 eq, BND 1000 fi, TDF 2000 -> 1800 eq/200 fi. 401k: 8000 eq/2000 fi.
    expect(a.equity).toBeCloseTo(3000 + 1800 + 8000);
    expect(a.fixedIncome).toBeCloseTo(1000 + 200 + 2000);
    expect(a.cash).toBe(0);
  });
  it('excludes non-investment accounts', () => {
    const d = fixture();
    const a = allocationNow(d, d.accounts);
    expect(a.cash).toBe(0); // checking is not counted
  });
  it('historical allocation scales the mix to that day\'s value', () => {
    const d = fixture();
    const ira = d.accounts[1];
    const v = accountAllocationOn(d, ira, '2026-01-20'); // value 5000, mix from current holdings (no holdings snapshots)
    expect(v.equity + v.fixedIncome).toBeCloseTo(5000);
    expect(v.equity / 5000).toBeCloseTo(4800 / 6000);
  });
});

describe('backup', () => {
  it('round-trips without the API key', () => {
    const d = { ...fixture(), settings: { finnhubKey: 'secret', githubBackup: { owner: 'o', repo: 'r', token: 'ghsecret', enabled: true } } };
    const file = JSON.parse(JSON.stringify(toBackup(d)));
    expect(JSON.stringify(file)).not.toContain('secret');
    const back = fromBackup(file, { finnhubKey: 'kept' });
    expect(back.accounts).toEqual(d.accounts);
    expect(back.snapshots).toEqual(d.snapshots);
    expect(back.settings.finnhubKey).toBe('kept');
  });
  it('rejects other files', () => {
    expect(() => fromBackup({ hello: 1 })).toThrow();
  });
});

describe('sample data', () => {
  it('ends at the live values and can be removed cleanly', () => {
    const d = sampleData('2026-06-30');
    for (const a of d.accounts) {
      const list = d.snapshots[a.id];
      expect(list[list.length - 1].date).toBe('2026-06-30');
      expect(list[list.length - 1].value).toBeCloseTo(accountValue(d, a), 2);
    }
    const empty = withoutSample(d);
    expect(empty.accounts.length).toBe(0);
    expect(Object.keys(empty.snapshots).length).toBe(0);
  });
});

describe('target allocation', () => {
  const now = { equity: 7500, fixedIncome: 1500, cash: 1000, alternatives: 0 };
  const target = { equity: 70, fixedIncome: 25, cash: 5, alternatives: 0 };
  it('measures drift and the trades to rebalance', () => {
    const r = Object.fromEntries(rebalance(now, target).map((x) => [x.cls, x]));
    expect(r.equity.drift).toBeCloseTo(5);
    expect(r.equity.trade).toBeCloseTo(-500);
    expect(r.fixedIncome.trade).toBeCloseTo(1000);
    expect(r.cash.trade).toBeCloseTo(-500);
  });
  it('spreads new money over underweight classes without selling', () => {
    const r = Object.fromEntries(rebalance(now, target, 2000).map((x) => [x.cls, x.trade]));
    // After: 12,000 total; bonds need 3,000 − 1,500 = 1,500; equity needs 8,400 − 7,500 = 900; total need 2,400 → scaled to 2,000.
    expect(r.fixedIncome).toBeCloseTo(1250);
    expect(r.equity).toBeCloseTo(750);
    expect(r.cash).toBe(0);
  });
});
