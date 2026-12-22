import { describe, expect, it } from 'vitest';
import { rebalance } from './calc';
import { cashPosition, investedDollars, investedTarget } from './cashGoal';
import type { Account, AppData, Holding } from './types';

const acct = (id: string, p: Partial<Account>): Account => ({
  id, name: id, institution: '', category: 'cash', subtype: 'Checking', currency: 'USD', tracking: 'balance', balance: 0, createdAt: '', ...p,
});
const hold = (id: string, accountId: string, value: number, cls: 'equity' | 'cash' | 'fixedIncome'): Holding => ({
  id, accountId, name: id, shares: value, price: 1, priceSource: 'manual',
  allocation: { equity: 0, fixedIncome: 0, cash: 0, alternatives: 0, [cls]: 100 },
});

const data = (): AppData => ({
  accounts: [
    acct('chk', { balance: 4000 }),
    acct('sav', { balance: 10000, subtype: 'Savings' }),
    acct('ira', { category: 'investment', subtype: 'Roth IRA', tracking: 'holdings' }),
    acct('old', { balance: 999, closed: true }),
    acct('card', { category: 'credit', subtype: 'Credit Card', balance: 500 }),
  ],
  holdings: [hold('vti', 'ira', 30000, 'equity'), hold('bnd', 'ira', 10000, 'fixedIncome'), hold('mm', 'ira', 2000, 'cash')],
  snapshots: {},
  settings: {},
});

describe('cash goal', () => {
  it('counts bank accounts and brokerage cash, not closed accounts or debts', () => {
    const p = cashPosition(data(), undefined, { mode: 'amount', amount: 20000, currency: 'USD' });
    expect(p.bank).toBe(14000);
    expect(p.brokerage).toBe(2000);
    expect(p.total).toBe(16000);
    expect(p.gap).toBe(4000);
    expect(p.progress).toBeCloseTo(0.8);
  });

  it('supports months of expenses and excluded accounts', () => {
    const p = cashPosition(data(), undefined, { mode: 'months', monthly: 2000, months: 6, currency: 'USD', exclude: ['sav'] });
    expect(p.target).toBe(12000);
    expect(p.total).toBe(6000);
    expect(p.sources.find((s) => s.account.id === 'sav')!.included).toBe(false);
  });

  it('measures the target mix on invested money only', () => {
    expect(investedTarget({ equity: 72, fixedIncome: 18, cash: 10, alternatives: 0 })).toEqual({ equity: 80, fixedIncome: 20, cash: 0, alternatives: 0 });
    expect(investedTarget({ equity: 0, fixedIncome: 0, cash: 100, alternatives: 0 })).toBeNull();
    const rows = rebalance(investedDollars({ equity: 30000, fixedIncome: 10000, cash: 2000, alternatives: 0 }), investedTarget({ equity: 80, fixedIncome: 20, cash: 0, alternatives: 0 })!);
    const eq = rows.find((r) => r.cls === 'equity')!;
    expect(eq.currentPct).toBe(75);
    expect(eq.trade).toBe(2000);
    expect(rows.find((r) => r.cls === 'cash')!.current).toBe(0);
  });
});
