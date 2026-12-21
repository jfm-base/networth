import { describe, expect, it } from 'vitest';
import { contributedSeries, growthSummary } from './returns';
import type { AppData } from './types';

// Today is fixed by passing `end`; the last value then comes from history, not live values.
const END = '2026-12-31';
const data = (): AppData => ({
  settings: { contributionsSince: '2026-01-01' },
  accounts: [
    { id: 'ira', name: 'IRA', institution: 'X', category: 'investment', subtype: 'Roth IRA', currency: 'USD', tracking: 'balance', balance: 0, createdAt: '' },
    { id: 'new', name: 'New', institution: 'Y', category: 'investment', subtype: 'Brokerage', currency: 'USD', tracking: 'balance', balance: 0, createdAt: '' },
  ],
  holdings: [],
  snapshots: {
    ira: [
      { accountId: 'ira', date: '2026-01-01', value: 10000 },
      { accountId: 'ira', date: '2026-07-01', value: 16000 },
      { accountId: 'ira', date: '2026-12-31', value: 17000 },
    ],
    new: [
      { accountId: 'new', date: '2026-10-01', value: 2000 },
      { accountId: 'new', date: '2026-12-31', value: 2100 },
    ],
  },
  flows: {
    ira: [{ id: 'f1', accountId: 'ira', date: '2026-07-01', amount: 5000, source: 'update' }],
  },
});

describe('contributions vs growth', () => {
  it('splits a period into start, contributions, new accounts and growth', () => {
    const g = growthSummary(data(), data().accounts, 'ALL', { end: END });
    expect(g.startValue).toBe(10000);
    expect(g.contributions).toBe(5000);
    expect(g.added).toBe(2000);
    expect(g.endValue).toBe(19100);
    expect(g.growth).toBe(2100); // 19100 − 10000 − 5000 − 2000
    expect(g.partial).toBe(false);
    // Modified Dietz: 2100 / (10000 + 5000·(183/364) + 2000·(91/364))
    expect(g.returnPct!).toBeCloseTo(2100 / (10000 + 5000 * (183 / 364) + 2000 * (91 / 364)), 6);
  });

  it('works per account in its own currency and flags periods before tracking began', () => {
    const d = data();
    d.settings.contributionsSince = '2026-08-01';
    const g = growthSummary(d, [d.accounts[0]], 'ALL', { end: END, native: true });
    expect(g.growth).toBe(2000);
    expect(g.partial).toBe(true);
  });

  it('withdrawals reduce contributions', () => {
    const d = data();
    d.flows!.ira.push({ id: 'f2', accountId: 'ira', date: '2026-11-01', amount: -1000, source: 'manual' });
    const g = growthSummary(d, [d.accounts[0]], 'ALL', { end: END, native: true });
    expect(g.contributions).toBe(4000);
    expect(g.growth).toBe(3000);
  });

  it('builds the "money put in" line', () => {
    const pts = contributedSeries(data(), data().accounts, 'ALL', { end: END });
    expect(pts[0].value).toBe(10000);
    expect(pts.at(-1)!.value).toBe(17000);
    expect(pts.find((p) => p.date >= '2026-07-01' && p.date < '2026-10-01')!.value).toBe(15000);
  });
});
