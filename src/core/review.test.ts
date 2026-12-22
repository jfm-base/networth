import { describe, expect, it } from 'vitest';
import { reviewYears, yearReview } from './review';
import { lastReviewed, staleAccounts } from './stale';
import type { AppData } from './types';

const acct = (id: string, p: Record<string, unknown> = {}) => ({
  id, name: id, institution: '', category: 'cash', subtype: 'Checking', currency: 'USD', tracking: 'balance', balance: 0, createdAt: '2025-01-01T00:00:00Z', ...p,
}) as AppData['accounts'][number];

const data = (): AppData => ({
  settings: {},
  accounts: [
    acct('chk'),
    acct('ira', { category: 'investment', subtype: 'Roth IRA' }),
    acct('card', { category: 'credit', subtype: 'Credit Card' }),
    acct('new', { category: 'investment', subtype: 'Brokerage' }),
  ],
  holdings: [],
  snapshots: {
    chk: [{ accountId: 'chk', date: '2025-06-01', value: 1000 }, { accountId: 'chk', date: '2026-06-01', value: 3000 }],
    ira: [{ accountId: 'ira', date: '2025-06-01', value: 10000 }, { accountId: 'ira', date: '2026-12-01', value: 9000 }],
    card: [{ accountId: 'card', date: '2025-06-01', value: 2000 }, { accountId: 'card', date: '2026-03-01', value: 500 }],
    new: [{ accountId: 'new', date: '2026-09-01', value: 4000 }],
  },
  flows: {},
});

describe('year in review', () => {
  it('sums up a past year from Jan 1 to Dec 31', () => {
    const r = yearReview(data(), 2026, undefined, '2027-02-01');
    expect(r.start).toBe('2026-01-01');
    expect(r.end).toBe('2026-12-31');
    expect(r.isCurrent).toBe(false);
    // start: 1000 + 10000 − 2000; end: 3000 + 9000 + 4000 − 500
    expect(r.netWorth.start).toBe(9000);
    expect(r.netWorth.end).toBe(15500);
    expect(r.netWorth.change).toBe(6500);
    expect(r.debtPaid).toBe(1500);
    expect(r.accountsAdded).toBe(1);
    expect(r.best?.account.id).toBe('chk');
    expect(r.worst?.account.id).toBe('ira');
    expect(r.high.value).toBe(16500); // Sep–Nov, before the IRA fell
    expect(r.high.date >= '2026-09-01' && r.high.date < '2026-12-01').toBe(true);
    // Investments: 10000 → 13000, of which 4000 is a new account: growth −1000
    expect(r.invest!.added).toBe(4000);
    expect(r.invest!.growth).toBe(-1000);
  });

  it('starts from the first entry when tracking began during the year', () => {
    const r = yearReview(data(), 2025, undefined, '2027-02-01');
    expect(r.startedLate).toBe(true);
    expect(r.start).toBe('2025-06-01');
    expect(r.netWorth.start).toBe(9000);
  });

  it('lists years with data, newest first', () => {
    const years = reviewYears(data());
    expect(years[0]).toBe(new Date().getFullYear());
    expect(years.at(-1)).toBe(2025);
  });
});

describe('stale accounts', () => {
  const now = new Date('2026-12-22T12:00:00Z').getTime();
  it('uses when you last entered or confirmed a value', () => {
    const d = data();
    d.accounts[0].reviewedAt = '2026-12-01T00:00:00Z';
    d.accounts[1].balanceUpdatedAt = '2026-08-01T00:00:00Z';
    d.accounts[2].balanceUpdatedAt = '2026-12-20T00:00:00Z';
    d.accounts[3].reviewedAt = '2026-10-15T00:00:00Z';
    expect(lastReviewed(d, d.accounts[1])).toBe('2026-08-01T00:00:00Z');
    expect(staleAccounts(d, 60, now).map((s) => [s.account.id, s.days])).toEqual([['ira', 143], ['new', 68]]);
    expect(staleAccounts(d, 0, now)).toEqual([]);
    d.accounts[1].closed = true;
    expect(staleAccounts(d, 60, now).map((s) => s.account.id)).toEqual(['new']);
  });

  it('ignores automatic price refreshes on holdings accounts', () => {
    const d = data();
    const inv = { ...d.accounts[1], tracking: 'holdings' as const, balanceUpdatedAt: '2026-01-01T00:00:00Z' };
    d.accounts[1] = inv;
    d.holdings = [{ id: 'h', accountId: 'ira', symbol: 'VTI', name: 'VTI', shares: 1, price: 1, priceSource: 'auto', priceUpdatedAt: '2026-12-22T00:00:00Z', allocation: { equity: 100, fixedIncome: 0, cash: 0, alternatives: 0 } }];
    expect(lastReviewed(d, inv)).toBe('2026-01-01T00:00:00Z');
  });
});
