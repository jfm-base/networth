import type { Allocation } from './types';

/**
 * Quotes come from Finnhub (free key at finnhub.io). It covers US stocks and ETFs;
 * many mutual funds and 401(k) collective trusts return no quote, so those
 * holdings fall back to a manually entered price.
 */
const BASE = 'https://finnhub.io/api/v1';

export interface Quote { symbol: string; price: number | null; error?: string }

export async function fetchQuote(symbol: string, key: string, signal?: AbortSignal): Promise<Quote> {
  try {
    const r = await fetch(`${BASE}/quote?symbol=${encodeURIComponent(symbol)}&token=${encodeURIComponent(key)}`, { signal });
    if (r.status === 401 || r.status === 403) return { symbol, price: null, error: 'Invalid API key' };
    if (r.status === 429) return { symbol, price: null, error: 'Rate limited, try again in a minute' };
    if (!r.ok) return { symbol, price: null, error: `HTTP ${r.status}` };
    const j = await r.json();
    // Finnhub returns c=0 for unknown symbols.
    const price = typeof j.c === 'number' && j.c > 0 ? j.c : null;
    return { symbol, price, error: price ? undefined : 'No quote for this ticker' };
  } catch (e) {
    return { symbol, price: null, error: (e as Error).message || 'Network error' };
  }
}

export async function fetchQuotes(symbols: string[], key: string): Promise<Quote[]> {
  const uniq = [...new Set(symbols.map((s) => s.toUpperCase()))];
  const out: Quote[] = [];
  // Small batches keep us well inside the free tier's 60 calls/minute.
  for (let i = 0; i < uniq.length; i += 8) {
    out.push(...(await Promise.all(uniq.slice(i, i + 8).map((s) => fetchQuote(s, key)))));
  }
  return out;
}

export async function lookupName(symbol: string, key: string): Promise<string | null> {
  try {
    const r = await fetch(`${BASE}/search?q=${encodeURIComponent(symbol)}&token=${encodeURIComponent(key)}`);
    if (!r.ok) return null;
    const j = await r.json();
    const hit = (j.result ?? []).find((x: { symbol: string }) => x.symbol?.toUpperCase() === symbol.toUpperCase());
    return hit?.description ? titleCase(hit.description) : null;
  } catch {
    return null;
  }
}

const titleCase = (s: string) =>
  s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\b(Etf|Us|Ii|Iii|Reit|Tr|Sp|Msci|Esg)\b/g, (m) => m.toUpperCase());

/** Suggested name and asset-class split for common tickers. Users can always override. */
export const KNOWN_TICKERS: Record<string, { name: string; allocation: Partial<Allocation> }> = {
  VTI: { name: 'Vanguard Total Stock Market ETF', allocation: { equity: 100 } },
  VOO: { name: 'Vanguard S&P 500 ETF', allocation: { equity: 100 } },
  SPY: { name: 'SPDR S&P 500 ETF', allocation: { equity: 100 } },
  IVV: { name: 'iShares Core S&P 500 ETF', allocation: { equity: 100 } },
  QQQ: { name: 'Invesco QQQ Trust', allocation: { equity: 100 } },
  VXUS: { name: 'Vanguard Total International Stock ETF', allocation: { equity: 100 } },
  VEA: { name: 'Vanguard FTSE Developed Markets ETF', allocation: { equity: 100 } },
  VWO: { name: 'Vanguard FTSE Emerging Markets ETF', allocation: { equity: 100 } },
  VT: { name: 'Vanguard Total World Stock ETF', allocation: { equity: 100 } },
  SCHB: { name: 'Schwab U.S. Broad Market ETF', allocation: { equity: 100 } },
  SCHX: { name: 'Schwab U.S. Large-Cap ETF', allocation: { equity: 100 } },
  SCHD: { name: 'Schwab U.S. Dividend Equity ETF', allocation: { equity: 100 } },
  SCHF: { name: 'Schwab International Equity ETF', allocation: { equity: 100 } },
  SCHA: { name: 'Schwab U.S. Small-Cap ETF', allocation: { equity: 100 } },
  SWTSX: { name: 'Schwab Total Stock Market Index', allocation: { equity: 100 } },
  SWPPX: { name: 'Schwab S&P 500 Index Fund', allocation: { equity: 100 } },
  VTSAX: { name: 'Vanguard Total Stock Market Index Admiral', allocation: { equity: 100 } },
  VFIAX: { name: 'Vanguard 500 Index Admiral', allocation: { equity: 100 } },
  VTIAX: { name: 'Vanguard Total Intl Stock Index Admiral', allocation: { equity: 100 } },
  FXAIX: { name: 'Fidelity 500 Index Fund', allocation: { equity: 100 } },
  FSKAX: { name: 'Fidelity Total Market Index Fund', allocation: { equity: 100 } },
  BND: { name: 'Vanguard Total Bond Market ETF', allocation: { fixedIncome: 100 } },
  AGG: { name: 'iShares Core U.S. Aggregate Bond ETF', allocation: { fixedIncome: 100 } },
  BNDX: { name: 'Vanguard Total International Bond ETF', allocation: { fixedIncome: 100 } },
  SCHZ: { name: 'Schwab U.S. Aggregate Bond ETF', allocation: { fixedIncome: 100 } },
  SCHP: { name: 'Schwab U.S. TIPS ETF', allocation: { fixedIncome: 100 } },
  VBTLX: { name: 'Vanguard Total Bond Market Index Admiral', allocation: { fixedIncome: 100 } },
  TLT: { name: 'iShares 20+ Year Treasury Bond ETF', allocation: { fixedIncome: 100 } },
  SGOV: { name: 'iShares 0-3 Month Treasury Bond ETF', allocation: { cash: 100 } },
  BIL: { name: 'SPDR Bloomberg 1-3 Month T-Bill ETF', allocation: { cash: 100 } },
  SWVXX: { name: 'Schwab Value Advantage Money Fund', allocation: { cash: 100 } },
  SNVXX: { name: 'Schwab Government Money Fund', allocation: { cash: 100 } },
  VMFXX: { name: 'Vanguard Federal Money Market Fund', allocation: { cash: 100 } },
  SPAXX: { name: 'Fidelity Government Money Market', allocation: { cash: 100 } },
  VNQ: { name: 'Vanguard Real Estate ETF', allocation: { alternatives: 100 } },
  SCHH: { name: 'Schwab U.S. REIT ETF', allocation: { alternatives: 100 } },
  GLD: { name: 'SPDR Gold Shares', allocation: { alternatives: 100 } },
  IAU: { name: 'iShares Gold Trust', allocation: { alternatives: 100 } },
  IBIT: { name: 'iShares Bitcoin Trust ETF', allocation: { alternatives: 100 } },
  AOR: { name: 'iShares Core 60/40 Balanced Allocation ETF', allocation: { equity: 60, fixedIncome: 40 } },
  AOA: { name: 'iShares Core 80/20 Aggressive Allocation ETF', allocation: { equity: 80, fixedIncome: 20 } },
  VBIAX: { name: 'Vanguard Balanced Index Admiral', allocation: { equity: 60, fixedIncome: 40 } },
};

/** Money-market tickers behave like cash: price is always $1.00. */
export const isMoneyMarket = (sym?: string) => !!sym && ['SWVXX', 'SNVXX', 'VMFXX', 'SPAXX', 'FDRXX', 'SNSXX'].includes(sym.toUpperCase());
