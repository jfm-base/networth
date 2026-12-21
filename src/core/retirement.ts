import { accountCcy, accountValue, activeAccounts, allocationNow, type AllocationDollars } from './calc';
import { convert, type Fx } from './fx';
import type { Account, AppData } from './types';

/**
 * Retirement readiness: a yearly projection in today's money (growth rates are
 * converted to real rates with the inflation assumption), split into tax buckets.
 */

export type TaxBucket = 'taxable' | 'deferred' | 'free';
export const BUCKETS: TaxBucket[] = ['taxable', 'deferred', 'free'];
export const BUCKET_LABEL: Record<TaxBucket, string> = { taxable: 'Taxable', deferred: 'Tax-deferred', free: 'Tax-free' };
export const BUCKET_HINT: Record<TaxBucket, string> = {
  taxable: 'Brokerage, Depot, bank savings',
  deferred: 'Traditional IRA, 401(k), 403(b)',
  free: 'Roth IRA, Roth 401(k), HSA',
};
export type Buckets = Record<TaxBucket, number>;
const zero = (): Buckets => ({ taxable: 0, deferred: 0, free: 0 });

export interface RetirementPlan {
  /** Currency every amount in the plan is in. */
  currency: string;
  birthYear?: number;
  retireAge: number;
  /** Plan to this age (life expectancy, with a margin). */
  lifeAge: number;
  /** Expected yearly return before inflation, %. */
  growth: number;
  inflation: number;
  /** ± percentage points for the pessimistic / optimistic range. */
  spread: number;
  /** Yearly spending in retirement, today's money. */
  spending: number;
  /** Safe withdrawal rate, %. */
  withdrawalRate: number;
  /** Fixed nest-egg target (today's money); replaces the spending-based target when set. */
  targetOverride?: number;
  /** % of each tax-deferred withdrawal lost to income tax. */
  taxDeferred: number;
  /** % of each taxable-account withdrawal lost to tax (only gains are taxed, so usually lower). */
  taxTaxable: number;
  /** US Social Security, in today's US dollars. */
  ss: { enabled: boolean; monthly: number; startAge: number };
  savings: {
    mode: 'amount' | 'percent';
    /** Yearly amount, for mode 'amount'. */
    amount: number;
    /** Yearly gross income and the % of it saved, for mode 'percent'. */
    income: number;
    percent: number;
    /** Yearly increase above inflation, %. */
    growth: number;
    /** Where new savings go, % per bucket. */
    split: Buckets;
  };
  /** Per-account choices; missing entries use the defaults from the account type. */
  accounts?: Record<string, { include?: boolean; bucket?: TaxBucket }>;
}

export const defaultPlan = (currency: string, split?: Buckets): RetirementPlan => ({
  currency, retireAge: 65, lifeAge: 95, growth: 7, inflation: 2.5, spread: 2,
  spending: 0, withdrawalRate: 4, taxDeferred: 20, taxTaxable: 10,
  ss: { enabled: false, monthly: 0, startAge: 67 },
  savings: { mode: 'amount', amount: 0, income: 0, percent: 15, growth: 0, split: split ?? { taxable: 100, deferred: 0, free: 0 } },
});

/* ---------------- Accounts and buckets ---------------- */

export const defaultBucket = (a: Pick<Account, 'category' | 'subtype'>): TaxBucket => {
  if (a.category !== 'investment') return 'taxable';
  if (/^(Traditional IRA|401\(k\)|403\(b\))$/.test(a.subtype)) return 'deferred';
  if (/^(Roth IRA|Roth 401\(k\)|HSA)$/.test(a.subtype)) return 'free';
  return 'taxable';
};

/** Investment accounts count by default (except 529 education plans); bank accounts don't. */
export const defaultInclude = (a: Pick<Account, 'category' | 'subtype'>) => a.category === 'investment' && a.subtype !== '529 Plan';

export interface PlanAccount { account: Account; include: boolean; bucket: TaxBucket; value: number }

/** Active investment and cash accounts with their plan settings and value in the plan currency. */
export const planAccounts = (data: AppData, plan: RetirementPlan, fx: Fx): PlanAccount[] =>
  activeAccounts(data)
    .filter((a) => a.category === 'investment' || a.category === 'cash')
    .map((a) => {
      const o = plan.accounts?.[a.id];
      return {
        account: a,
        include: o?.include ?? defaultInclude(a),
        bucket: o?.bucket ?? defaultBucket(a),
        value: convert(fx, accountValue(data, a, fx), accountCcy(a), plan.currency),
      };
    })
    .sort((x, y) => Number(y.include) - Number(x.include) || BUCKETS.indexOf(x.bucket) - BUCKETS.indexOf(y.bucket) || y.value - x.value);

export const bucketTotals = (accts: PlanAccount[]): Buckets => {
  const b = zero();
  for (const p of accts) if (p.include) b[p.bucket] += p.value;
  return b;
};

/** Asset-class mix per bucket (cash accounts count as cash), in the plan currency. */
export const bucketAllocation = (data: AppData, accts: PlanAccount[], fx: Fx, bucket: TaxBucket, ccy: string): AllocationDollars => {
  const inB = accts.filter((p) => p.include && p.bucket === bucket);
  const d = allocationNow(data, inB.map((p) => p.account), fx, ccy);
  for (const p of inB) if (p.account.category === 'cash') d.cash += p.value;
  return d;
};

/** Current mix of included money across buckets, as whole percentages summing to 100. */
export const splitOf = (b: Buckets): Buckets => {
  const t = b.taxable + b.deferred + b.free;
  if (t <= 0) return { taxable: 100, deferred: 0, free: 0 };
  const deferred = Math.round((b.deferred / t) * 100), free = Math.round((b.free / t) * 100);
  return { taxable: 100 - deferred - free, deferred, free };
};

/* ---------------- Projection ---------------- */

export const currentAge = (plan: RetirementPlan, year = new Date().getFullYear()) => (plan.birthYear ? year - plan.birthYear : 0);

export const realRate = (nominalPct: number, inflationPct: number) => (1 + nominalPct / 100) / (1 + inflationPct / 100) - 1;

export const yearlySavings = (plan: RetirementPlan) =>
  Math.max(0, plan.savings.mode === 'percent' ? (plan.savings.income * plan.savings.percent) / 100 : plan.savings.amount);

const taxOf = (plan: RetirementPlan): Buckets => ({
  taxable: clampTax(plan.taxTaxable), deferred: clampTax(plan.taxDeferred), free: 0,
});
const clampTax = (t: number) => Math.min(95, Math.max(0, t || 0)) / 100;

/** What the buckets are worth after the taxes due when they are spent. */
export const afterTax = (b: Buckets, plan: RetirementPlan) => {
  const t = taxOf(plan);
  return BUCKETS.reduce((s, k) => s + b[k] * (1 - t[k]), 0);
};

/** Social Security per year in the plan currency. `usdRate`: plan currency per US dollar. */
export const ssYearly = (plan: RetirementPlan, usdRate: number) => (plan.ss.enabled ? Math.max(0, plan.ss.monthly) * 12 * usdRate : 0);

/**
 * The nest egg needed at `retireAge` (today's money, after tax): spending not covered by
 * Social Security divided by the withdrawal rate, plus the years of Social Security still
 * to bridge if it starts after retiring. A fixed target replaces this when set.
 */
export const targetAt = (plan: RetirementPlan, usdRate: number, retireAge = plan.retireAge) => {
  if (plan.targetOverride && plan.targetOverride > 0) return plan.targetOverride;
  const ss = ssYearly(plan, usdRate);
  const wr = Math.max(0.5, plan.withdrawalRate || 4) / 100;
  const covered = Math.min(plan.spending, ss);
  const bridge = covered * Math.max(0, plan.ss.startAge - retireAge);
  return Math.max(0, plan.spending - ss) / wr + bridge;
};

export interface YearPoint {
  age: number;
  year: number;
  buckets: Buckets;
  /** Before tax. */
  total: number;
  /** After the taxes due on withdrawal. */
  afterTax: number;
}

export interface Projection {
  points: YearPoint[];
  /** First age at which spending could not be fully covered; null if the money lasts. */
  depletedAge: number | null;
}

export interface SimOptions {
  /** Nominal growth %, default the plan's. */
  growth?: number;
  retireAge?: number;
  /** Extra yearly savings on top of the plan's. */
  extraSavings?: number;
  usdRate?: number;
}

/** Year-by-year projection from `start` (today) to the plan's life age. */
export function simulate(plan: RetirementPlan, start: Buckets, opts: SimOptions = {}): Projection {
  const r = realRate(opts.growth ?? plan.growth, plan.inflation);
  const retireAge = opts.retireAge ?? plan.retireAge;
  const usdRate = opts.usdRate ?? 1;
  const tax = taxOf(plan);
  const age0 = currentAge(plan);
  const year0 = new Date().getFullYear();
  const split = normSplit(plan.savings.split);
  const save0 = yearlySavings(plan) + (opts.extraSavings ?? 0);
  const sg = (plan.savings.growth || 0) / 100;
  const ss = ssYearly(plan, usdRate);

  const b: Buckets = { ...start };
  const point = (age: number): YearPoint => ({
    age, year: year0 + (age - age0), buckets: { ...b }, total: b.taxable + b.deferred + b.free, afterTax: afterTax(b, plan),
  });
  const points = [point(age0)];
  let depletedAge: number | null = null;

  for (let age = age0, k = 0; age < Math.max(age0, plan.lifeAge); age++, k++) {
    if (age < retireAge) {
      const s = save0 * Math.pow(1 + sg, k);
      for (const key of BUCKETS) b[key] = b[key] * (1 + r) + s * split[key];
    } else {
      // Spend at the start of the year, then the rest grows.
      let need = plan.spending - (age >= plan.ss.startAge ? ss : 0);
      for (const key of BUCKETS) {
        if (need <= 0) break;
        const net = b[key] * (1 - tax[key]);
        const take = Math.min(need, net);
        b[key] -= take / (1 - tax[key]);
        need -= take;
      }
      if (need > 0.5 && depletedAge === null) depletedAge = age;
      for (const key of BUCKETS) b[key] = Math.max(0, b[key]) * (1 + r);
    }
    points.push(point(age + 1));
  }
  return { points, depletedAge };
}

const normSplit = (s: Buckets): Buckets => {
  const t = BUCKETS.reduce((x, k) => x + Math.max(0, s[k] || 0), 0);
  if (!t) return { taxable: 1, deferred: 0, free: 0 };
  return { taxable: Math.max(0, s.taxable) / t, deferred: Math.max(0, s.deferred) / t, free: Math.max(0, s.free) / t };
};

const at = (p: Projection, age: number) => p.points.find((x) => x.age === age) ?? p.points[p.points.length - 1];

export interface Readiness {
  age: number;
  target: number;
  /** Projected after-tax value at retirement (low / expected / high growth). */
  atRetire: { low: number; mid: number; high: number };
  /** Before tax, expected growth. */
  atRetireTotal: number;
  funded: number;
  status: 'on-track' | 'close' | 'behind';
  /** Earliest age the projection reaches the target (saving until then), or null. */
  readyAge: number | null;
  /** Extra yearly savings needed to be on track at the planned age (0 if on track, null if no years left to save). */
  extraNeeded: number | null;
  /** Age the money runs out under each scenario (null = lasts to the life age). */
  lasts: { low: number | null; mid: number | null; high: number | null };
  low: Projection;
  mid: Projection;
  high: Projection;
}

export function readiness(plan: RetirementPlan, start: Buckets, usdRate = 1): Readiness {
  const age = currentAge(plan);
  const retireAge = Math.max(age, plan.retireAge);
  const p = { ...plan, retireAge };
  const sim = (g: number) => simulate(p, start, { growth: g, usdRate });
  const mid = sim(plan.growth), low = sim(plan.growth - plan.spread), high = sim(plan.growth + plan.spread);
  const target = targetAt(p, usdRate);
  const midAt = at(mid, retireAge).afterTax;
  const funded = target > 0 ? midAt / target : midAt > 0 ? 1 : 0;

  // Keep saving until each candidate age: the path up to that age doesn't depend on when you stop.
  const acc = simulate({ ...p, retireAge: p.lifeAge }, start, { usdRate });
  const readyAge = target > 0 || plan.targetOverride
    ? acc.points.find((x) => x.age >= age && x.afterTax >= targetAt(p, usdRate, x.age))?.age ?? null
    : null;

  let extraNeeded: number | null = 0;
  if (funded < 1) {
    if (retireAge <= age) extraNeeded = null;
    else {
      // Value at retirement is linear in yearly savings.
      const unit = 10000;
      const more = at(simulate(p, start, { usdRate, extraSavings: unit }), retireAge).afterTax;
      const slope = (more - midAt) / unit;
      extraNeeded = slope > 0 ? (target - midAt) / slope : null;
    }
  }

  return {
    age, target, funded,
    atRetire: { low: at(low, retireAge).afterTax, mid: midAt, high: at(high, retireAge).afterTax },
    atRetireTotal: at(mid, retireAge).total,
    status: funded >= 1 ? 'on-track' : funded >= 0.8 ? 'close' : 'behind',
    readyAge, extraNeeded,
    lasts: { low: low.depletedAge, mid: mid.depletedAge, high: high.depletedAge },
    low, mid, high,
  };
}
