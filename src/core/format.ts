const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

export const money = (n: number) => usd.format(n);
export const money0 = (n: number) => usd0.format(n);
export const compactMoney = (n: number) => {
  const a = Math.abs(n), s = n < 0 ? '-' : '';
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`;
  if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(a >= 1e5 ? 0 : 1)}K`;
  return `${s}$${a.toFixed(0)}`;
};
export const pct = (n: number | null, digits = 1) => (n === null || !isFinite(n) ? '—' : `${(n * 100).toFixed(digits)}%`);
export const shares = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 4 });

/** Parse user-typed money/number: allows $, commas, spaces. Returns NaN when invalid. */
export const parseNum = (s: string): number => {
  const t = s.replace(/[$,\s]/g, '');
  if (t === '' || t === '-' || t === '.') return NaN;
  return Number(t);
};
