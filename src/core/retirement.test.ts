import { describe, expect, it } from 'vitest';
import { identityFx } from './fx';
import { sampleData } from './sample';
import {
  afterTax, bucketTotals, defaultBucket, defaultPlan, planAccounts, readiness, realRate, simulate, splitOf, targetAt, type RetirementPlan,
} from './retirement';

const plan = (p: Partial<RetirementPlan> = {}): RetirementPlan => ({
  ...defaultPlan('USD'), birthYear: new Date().getFullYear() - 40, spending: 40000, ...p,
});

describe('retirement plan', () => {
  it('maps account types to tax buckets', () => {
    expect(defaultBucket({ category: 'investment', subtype: 'Roth IRA' })).toBe('free');
    expect(defaultBucket({ category: 'investment', subtype: '401(k)' })).toBe('deferred');
    expect(defaultBucket({ category: 'investment', subtype: 'Roth 401(k)' })).toBe('free');
    expect(defaultBucket({ category: 'investment', subtype: 'Brokerage' })).toBe('taxable');
    expect(defaultBucket({ category: 'cash', subtype: 'Savings' })).toBe('taxable');
  });

  it('includes investment accounts by default and honours overrides', () => {
    const d = sampleData();
    const p = plan();
    const accts = planAccounts(d, p, identityFx());
    expect(accts.filter((a) => a.include).every((a) => a.account.category === 'investment')).toBe(true);
    const cash = accts.find((a) => a.account.category === 'cash')!;
    const withCash = planAccounts(d, { ...p, accounts: { [cash.account.id]: { include: true, bucket: 'free' } } }, identityFx());
    expect(bucketTotals(withCash).free).toBeCloseTo(bucketTotals(accts).free + cash.value, 2);
  });

  it('uses real returns: growth equal to inflation keeps money flat', () => {
    expect(realRate(2.5, 2.5)).toBeCloseTo(0, 10);
    const sim = simulate(plan({ growth: 2.5, spending: 0, savings: { ...defaultPlan('USD').savings, amount: 0 } }), { taxable: 1000, deferred: 0, free: 0 });
    expect(sim.points.at(-1)!.total).toBeCloseTo(1000, 6);
    expect(sim.points[0].age).toBe(40);
    expect(sim.points.at(-1)!.age).toBe(95);
  });

  it('adds savings by the split and taxes deferred money on the way out', () => {
    const p = plan({ growth: 2.5, retireAge: 42, spending: 0, savings: { ...defaultPlan('USD').savings, amount: 1000, split: { taxable: 50, deferred: 50, free: 0 } } });
    const sim = simulate(p, { taxable: 0, deferred: 0, free: 0 });
    const at42 = sim.points.find((x) => x.age === 42)!;
    expect(at42.buckets.taxable).toBeCloseTo(1000, 6);
    expect(at42.buckets.deferred).toBeCloseTo(1000, 6);
    // 10% on taxable, 20% on deferred by default
    expect(afterTax(at42.buckets, p)).toBeCloseTo(900 + 800, 6);
  });

  it('target: spending over the withdrawal rate, less Social Security, plus the bridge years', () => {
    expect(targetAt(plan(), 1)).toBeCloseTo(1_000_000, 6);
    const ss = plan({ ss: { enabled: true, monthly: 1000, startAge: 67 } });
    // (40k − 12k) / 4% = 700k, plus 2 years × 12k before it starts
    expect(targetAt(ss, 1)).toBeCloseTo(700_000 + 24_000, 6);
    // in another plan currency: 1 USD = 0.9
    expect(targetAt(ss, 0.9)).toBeCloseTo((40000 - 10800) / 0.04 + 2 * 10800, 6);
    expect(targetAt(plan({ targetOverride: 1_500_000 }), 1)).toBe(1_500_000);
  });

  it('runs out of money when spending is too high, and Social Security helps', () => {
    const p = plan({ growth: 2.5, retireAge: 65, spending: 50000 });
    const start = { taxable: 500_000, deferred: 0, free: 0 };
    const broke = simulate(p, start);
    // 450k after tax / 50k a year ≈ 9 years
    expect(broke.depletedAge).toBe(74);
    const withSS = simulate({ ...p, ss: { enabled: true, monthly: 3000, startAge: 67 } }, start);
    expect(withSS.depletedAge === null || withSS.depletedAge > 90).toBe(true);
  });

  it('reports readiness, ready age and the extra savings needed', () => {
    const p = plan({ savings: { ...defaultPlan('USD').savings, amount: 10000 } });
    const r = readiness(p, { taxable: 100_000, deferred: 100_000, free: 50_000 });
    expect(r.target).toBeCloseTo(1_000_000, 6);
    expect(r.atRetire.low).toBeLessThan(r.atRetire.mid);
    expect(r.atRetire.high).toBeGreaterThan(r.atRetire.mid);
    if (r.funded < 1) {
      const fixed = readiness({ ...p, savings: { ...p.savings, amount: 10000 + r.extraNeeded! } }, { taxable: 100_000, deferred: 100_000, free: 50_000 });
      expect(fixed.funded).toBeCloseTo(1, 4);
      expect(r.readyAge === null || r.readyAge > 65).toBe(true);
    } else {
      expect(r.readyAge!).toBeLessThanOrEqual(65);
    }
  });

  it('splits whole percentages from current buckets', () => {
    expect(splitOf({ taxable: 1, deferred: 1, free: 1 })).toEqual({ taxable: 34, deferred: 33, free: 33 });
    expect(splitOf({ taxable: 0, deferred: 0, free: 0 })).toEqual({ taxable: 100, deferred: 0, free: 0 });
  });
});
