import { addDays, today } from './dates';
import { holdingValue, round2, upsertSnapshot } from './calc';
import type { Account, AppData, Holding, Snapshot } from './types';

/** Deterministic pseudo-random so sample data looks the same every time. */
const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

export const SAMPLE_PREFIX = 'sample-';

/** Demo data with ~14 months of weekly history. All ids start with SAMPLE_PREFIX. */
export function sampleData(end = today()): AppData {
  const rand = rng(42);
  const now = new Date().toISOString();
  const acct = (id: string, p: Partial<Account>): Account => ({
    id: SAMPLE_PREFIX + id, name: '', institution: '', category: 'cash', subtype: 'Checking', currency: 'USD',
    tracking: 'balance', balance: 0, createdAt: now, balanceUpdatedAt: now, ...p,
  });
  const accounts: Account[] = [
    acct('chk', { name: 'Everyday Checking', institution: 'Chase', subtype: 'Checking', balance: 6131.89 }),
    acct('giro', { name: 'Girokonto', institution: 'Sparkasse', subtype: 'Checking', currency: 'EUR', balance: 4200 }),
    acct('sav', { name: 'High-Yield Savings', institution: 'Ally', subtype: 'Savings', balance: 15200 }),
    acct('roth', { name: 'Roth IRA', institution: 'Schwab', category: 'investment', subtype: 'Roth IRA', tracking: 'holdings' }),
    acct('401k', { name: 'Employer 401(k)', institution: 'Fidelity', category: 'investment', subtype: '401(k)', tracking: 'holdings' }),
    acct('529', { name: 'NY 529', institution: 'NY 529 Direct', category: 'investment', subtype: '529 Plan', balance: 1782.23, allocation: { equity: 80, fixedIncome: 20, cash: 0, alternatives: 0 } }),
    acct('home', { name: 'Home', institution: 'Estimated value', category: 'property', subtype: 'Real Estate', balance: 520000 }),
    acct('cc', { name: 'Sapphire Card', institution: 'Chase', category: 'credit', subtype: 'Credit Card', balance: 2761.71, creditLimit: 20000 }),
    acct('mort', { name: 'Mortgage', institution: 'Rocket', category: 'loan', subtype: 'Mortgage', balance: 386400 }),
  ];
  const h = (id: string, accountId: string, p: Partial<Holding>): Holding => ({
    id: SAMPLE_PREFIX + id, accountId: SAMPLE_PREFIX + accountId, name: '', shares: 0, price: 0,
    priceSource: 'auto', priceUpdatedAt: now, allocation: { equity: 0, fixedIncome: 0, cash: 0, alternatives: 0 }, ...p,
  });
  const holdings: Holding[] = [
    h('vti', 'roth', { symbol: 'VTI', name: 'Vanguard Total Stock Market ETF', shares: 160, price: 302.15, costBasis: 38000, allocation: { equity: 100, fixedIncome: 0, cash: 0, alternatives: 0 } }),
    h('vxus', 'roth', { symbol: 'VXUS', name: 'Vanguard Total International Stock ETF', shares: 210, price: 66.4, costBasis: 12500, allocation: { equity: 100, fixedIncome: 0, cash: 0, alternatives: 0 } }),
    h('bnd', 'roth', { symbol: 'BND', name: 'Vanguard Total Bond Market ETF', shares: 70, price: 73.9, costBasis: 5200, allocation: { equity: 0, fixedIncome: 100, cash: 0, alternatives: 0 } }),
    h('swvxx', 'roth', { symbol: 'SWVXX', name: 'Schwab Value Advantage Money Fund', shares: 1450.5, price: 1, priceSource: 'manual', allocation: { equity: 0, fixedIncome: 0, cash: 100, alternatives: 0 } }),
    h('tdf', '401k', { name: 'Target Date 2055 Trust', shares: 6120.4, price: 38.22, priceSource: 'manual', costBasis: 168000, allocation: { equity: 90, fixedIncome: 10, cash: 0, alternatives: 0 } }),
    h('sp', '401k', { name: 'S&P 500 Index Trust', shares: 410.2, price: 112.5, priceSource: 'manual', allocation: { equity: 100, fixedIncome: 0, cash: 0, alternatives: 0 } }),
    h('reit', '401k', { name: 'Real Estate Securities Fund', shares: 520, price: 17.3, priceSource: 'manual', allocation: { equity: 0, fixedIncome: 0, cash: 0, alternatives: 100 } }),
  ];

  const data: AppData = { accounts, holdings, snapshots: {}, settings: {} };
  const weeks = 60;
  // Walk backwards from today's values, then write snapshots oldest-first.
  const priceTrail = new Map<string, number[]>();
  for (const hd of holdings) {
    const trail = [hd.price];
    const vol = hd.allocation.equity ? 0.022 : hd.allocation.alternatives ? 0.025 : hd.allocation.fixedIncome ? 0.006 : 0;
    for (let w = 1; w <= weeks; w++) trail.push(round2(trail[w - 1] / (1 + 0.0025 * (hd.allocation.equity / 100) + (rand() - 0.5) * 2 * vol)));
    priceTrail.set(hd.id, trail);
  }
  const balanceTrail = (start: number, drift: number, noise: number) => {
    const t = [start];
    for (let w = 1; w <= weeks; w++) t.push(round2(Math.max(0, t[w - 1] - drift + (rand() - 0.5) * 2 * noise)));
    return t;
  };
  const bal: Record<string, number[]> = {
    chk: balanceTrail(6131.89, 0, 1800),
    giro: balanceTrail(4200, 20, 600),
    sav: balanceTrail(15200, 160, 40),
    '529': balanceTrail(1782.23, 25, 20),
    home: balanceTrail(520000, 600, 200),
    cc: balanceTrail(2761.71, 0, 900),
    mort: balanceTrail(386400, -560, 0),
  };
  for (let w = weeks; w >= 0; w--) {
    const date = addDays(end, -7 * w);
    for (const a of accounts) {
      const key = a.id.slice(SAMPLE_PREFIX.length);
      // Older accounts: the 529 started 40 weeks ago.
      if (key === '529' && w > 40) continue;
      let snap: Snapshot;
      if (a.tracking === 'holdings') {
        // Shares grew with contributions; scale older share counts down a bit.
        const hs = holdings.filter((x) => x.accountId === a.id).map((x) => {
          const shares = round2(x.shares * (1 - 0.003 * w));
          const price = priceTrail.get(x.id)![w];
          return { holdingId: x.id, symbol: x.symbol, name: x.name, shares, price, value: holdingValue({ shares, price }), allocation: { ...x.allocation } };
        });
        snap = { accountId: a.id, date, value: round2(hs.reduce((s, x) => s + x.value, 0)), holdings: hs };
      } else {
        snap = { accountId: a.id, date, value: bal[key][w] };
      }
      data.snapshots[a.id] = upsertSnapshot(data.snapshots[a.id], snap);
    }
  }
  return data;
}

export const hasSample = (d: AppData) => d.accounts.some((a) => a.id.startsWith(SAMPLE_PREFIX));

export const withoutSample = (d: AppData): AppData => ({
  ...d,
  accounts: d.accounts.filter((a) => !a.id.startsWith(SAMPLE_PREFIX)),
  holdings: d.holdings.filter((h) => !h.id.startsWith(SAMPLE_PREFIX)),
  snapshots: Object.fromEntries(Object.entries(d.snapshots).filter(([k]) => !k.startsWith(SAMPLE_PREFIX))),
  flows: Object.fromEntries(Object.entries(d.flows ?? {}).filter(([k]) => !k.startsWith(SAMPLE_PREFIX))),
});
