import { accountValueBase, activeAccounts, allocationNow, allocationTotal, type AllocationDollars } from './calc';
import { convert, identityFx, type Fx } from './fx';
import type { Account, AppData, Allocation, AssetClass } from './types';

/**
 * Cash is managed as its own savings goal (e.g. an emergency fund) rather than as
 * part of the investment mix. It counts bank accounts plus cash held inside
 * brokerage and retirement accounts.
 */
export interface CashGoal {
  /** A fixed amount, or a number of months of expenses. */
  mode: 'amount' | 'months';
  amount?: number;
  monthly?: number;
  months?: number;
  /** Currency the amounts were entered in. */
  currency: string;
  /** Accounts left out of the goal (e.g. money set aside for something else). */
  exclude?: string[];
}

/** Asset classes a target allocation can use: cash has its own goal. */
export const INVESTED_CLASSES: AssetClass[] = ['equity', 'fixedIncome', 'alternatives'];

export interface CashSource { account: Account; kind: 'bank' | 'brokerage'; value: number; included: boolean }

export interface CashPosition {
  sources: CashSource[];
  /** Included cash, in the reporting currency. */
  total: number;
  bank: number;
  brokerage: number;
  /** Goal in the reporting currency; 0 when no goal is set. */
  target: number;
  /** Monthly expenses in the reporting currency, in months mode. */
  monthly?: number;
  /** total ÷ target, 0–∞. */
  progress: number;
  /** Still to save (> 0) or above the goal (< 0). */
  gap: number;
}

export const goalTarget = (g: CashGoal | undefined, fx: Fx = identityFx()): number => {
  if (!g) return 0;
  const raw = g.mode === 'months' ? (g.monthly ?? 0) * (g.months ?? 6) : (g.amount ?? 0);
  return Math.max(0, convert(fx, raw, g.currency, fx.base));
};

export const cashPosition = (data: AppData, fx: Fx = identityFx(), goal: CashGoal | undefined = data.settings.cashGoal): CashPosition => {
  const out = new Set(goal?.exclude ?? []);
  const sources: CashSource[] = [];
  for (const a of activeAccounts(data)) {
    if (a.category === 'cash') {
      const v = accountValueBase(data, a, fx);
      if (v) sources.push({ account: a, kind: 'bank', value: v, included: !out.has(a.id) });
    } else if (a.category === 'investment') {
      const v = Math.round(allocationNow(data, [a], fx).cash * 100) / 100;
      if (v > 0.005) sources.push({ account: a, kind: 'brokerage', value: v, included: !out.has(a.id) });
    }
  }
  sources.sort((x, y) => y.value - x.value);
  const sum = (k?: CashSource['kind']) => sources.filter((s) => s.included && (!k || s.kind === k)).reduce((t, s) => t + s.value, 0);
  const total = sum();
  const target = goalTarget(goal, fx);
  return {
    sources,
    total,
    bank: sum('bank'),
    brokerage: sum('brokerage'),
    target,
    monthly: goal?.mode === 'months' ? convert(fx, goal.monthly ?? 0, goal.currency, fx.base) : undefined,
    progress: target ? total / target : 0,
    gap: target - total,
  };
};

/** Target mix without cash, rescaled to 100. null if nothing is left (e.g. an old 100% cash target). */
export const investedTarget = (t: Allocation | undefined): Allocation | null => {
  if (!t) return null;
  const rest = { ...t, cash: 0 };
  const total = allocationTotal(rest);
  if (!total) return null;
  const out = { ...rest };
  for (const c of INVESTED_CLASSES) out[c] = Math.round(((rest[c] || 0) / total) * 100 * 100) / 100;
  return out;
};

/** Invested money only: cash is counted by the cash goal. */
export const investedDollars = (d: AllocationDollars): AllocationDollars => ({ ...d, cash: 0 });
