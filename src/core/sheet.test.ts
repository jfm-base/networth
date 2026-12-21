import { describe, expect, it } from 'vitest';
import { accountValue } from './calc';
import { today } from './dates';
import { makeFx, mergeRates } from './fx';
import { sampleData } from './sample';
import { exportRows, parseCSV, planImport, templateRows, toCSV } from './sheet';
import { emptyData } from './types';

describe('CSV parsing', () => {
  it('handles quotes, BOM, CRLF and semicolons', () => {
    expect(parseCSV('\uFEFFa;b;c\r\n"x;1";"say ""hi""";\r\n\r\n')).toEqual([['a', 'b', 'c'], ['x;1', 'say "hi"', '']]);
    expect(parseCSV('a,b\n"line\nbreak",2')).toEqual([['a', 'b'], ['line\nbreak', '2']]);
  });
});

describe('spreadsheet round trip', () => {
  it('re-imports a full history export into an empty app with the same values', () => {
    const src = sampleData();
    const csv = toCSV(exportRows(src, 'history'));
    const plan = planImport(emptyData(), csv);
    expect(plan.errors).toEqual([]);
    expect(plan.data.accounts).toHaveLength(src.accounts.length);
    for (const a of src.accounts) {
      const b = plan.data.accounts.find((x) => x.name === a.name)!;
      expect(b.currency).toBe(a.currency);
      expect(b.category).toBe(a.category);
      expect(b.tracking).toBe(a.tracking);
      expect(plan.data.snapshots[b.id].length).toBe(src.snapshots[a.id].length);
      expect(accountValue(plan.data, b)).toBeCloseTo(accountValue(src, a), 1);
    }
    expect(plan.data.holdings).toHaveLength(src.holdings.length);
  });

  it('re-importing the current export into the same data changes nothing', () => {
    const src = sampleData();
    const plan = planImport(src, toCSV(exportRows(src, 'current')));
    expect(plan.errors).toEqual([]);
    expect(plan.createdAccounts).toEqual([]);
    const key = (h: { id: string; shares: number; price: number; priceSource: string }) => [h.id, h.shares, h.price, h.priceSource];
    const sort = (l: unknown[][]) => l.sort((x, y) => String(x[0]).localeCompare(String(y[0])));
    expect(sort(plan.data.holdings.map(key))).toEqual(sort(src.holdings.map(key)));
  });

  it('imports the template', () => {
    const fx = makeFx('EUR', mergeRates({}, { '2020-01-01': { USD: 1.2 } }));
    const plan = planImport(emptyData(), toCSV(templateRows()), fx);
    expect(plan.errors).toEqual([]);
    const depot = plan.data.accounts.find((a) => a.name === 'Depot')!;
    expect(depot.tracking).toBe('holdings');
    // 10 × 300.50 USD / 1.2 = 2504.17 € ; + 120.5 × 42.10 € = 5073.05 €
    expect(accountValue(plan.data, depot, fx)).toBeCloseTo(2504.17 + 5073.05, 1);
    const card = plan.data.accounts.find((a) => a.name === 'Credit Card')!;
    expect(card.category).toBe('credit');
    expect(card.balance).toBe(350);
    expect(plan.contributions).toBe(1);
    expect(plan.data.flows![depot.id]).toMatchObject([{ amount: 500, note: 'Monthly savings' }]);
  });
});

describe('importing hand-made sheets', () => {
  it('reads German Excel style (semicolon, comma decimals, DD.MM.YYYY)', () => {
    const csv = [
      'Date;Account;Institution;Account Type;Account Currency;Symbol;Holding;Shares;Price;Value',
      '31.01.2026;Girokonto;Sparkasse;Cash;EUR;;;;;1.234,56',
      '28.02.2026;Girokonto;Sparkasse;Cash;EUR;;;;;2.000,00',
      '28.02.2026;Depot;ING;Investment;EUR;;MSCI World ETF;12,5;80,10;',
      '28.02.2026;Depot;ING;Investment;EUR;;Tagesgeld;;;500',
    ].join('\n');
    const plan = planImport(emptyData(), csv);
    expect(plan.errors).toEqual([]);
    const giro = plan.data.accounts.find((a) => a.name === 'Girokonto')!;
    expect(plan.data.snapshots[giro.id].map((s) => [s.date, s.value])).toEqual([['2026-01-31', 1234.56], ['2026-02-28', 2000]]);
    const depot = plan.data.accounts.find((a) => a.name === 'Depot')!;
    expect(plan.data.snapshots[depot.id][0].value).toBeCloseTo(12.5 * 80.1 + 500);
    expect(plan.data.holdings.filter((h) => h.accountId === depot.id)).toHaveLength(2);
  });

  it('normalizes allocations, rejects bad rows and currency mismatches', () => {
    const src = sampleData();
    const csv = [
      'Date,Account,Institution,Account Currency,Symbol,Shares,Price,Equities %,Fixed Income %',
      `${today()},New Depot,X,USD,ABC,1,10,60,60`,
      `2026-13-01,New Depot,X,USD,ABC,1,10,,`,
      `${today()},Girokonto,Sparkasse,USD,,,,,`,
    ].join('\n');
    const plan = planImport(src, csv);
    expect(plan.errors.some((e) => e.includes('2026-13-01'))).toBe(true);
    expect(plan.errors.some((e) => e.startsWith('Girokonto'))).toBe(true);
    expect(plan.warnings.some((w) => w.includes('120%'))).toBe(true);
    const h = plan.data.holdings.find((x) => x.symbol === 'ABC')!;
    expect(h.allocation.equity).toBeCloseTo(50);
  });

  it('keeps current holdings when the file only has older dates', () => {
    const src = sampleData();
    const csv = 'Date,Account,Institution,Symbol,Shares,Price\n2020-01-01,Roth IRA,Schwab,VTI,1,100\n';
    const plan = planImport(src, csv);
    expect(plan.errors).toEqual([]);
    expect(plan.data.holdings).toEqual(src.holdings);
    const roth = plan.data.accounts.find((a) => a.name === 'Roth IRA')!;
    expect(plan.data.snapshots[roth.id][0]).toMatchObject({ date: '2020-01-01', value: 100 });
  });
});

describe('contributions in the spreadsheet', () => {
  const withFlows = () => {
    const src = sampleData();
    const inv = src.accounts.find((a) => a.category === 'investment')!;
    const d1 = src.snapshots[inv.id][0].date;
    src.flows = { [inv.id]: [
      { id: 'f1', accountId: inv.id, date: d1, amount: 1000, source: 'manual', note: 'Bonus, March' },
      { id: 'f2', accountId: inv.id, date: today(), amount: -250.5, source: 'update' },
    ] };
    return { src, inv };
  };

  it('exports them in history and brings them back on import', () => {
    const { src, inv } = withFlows();
    expect(exportRows(src, 'current').some((r) => r.Contribution)).toBe(false);
    const plan = planImport(emptyData(), toCSV(exportRows(src, 'history')));
    expect(plan.errors).toEqual([]);
    expect(plan.contributions).toBe(2);
    const b = plan.data.accounts.find((a) => a.name === inv.name)!;
    expect(plan.data.flows![b.id].map((f) => [f.date, f.amount, f.note])).toEqual([
      [src.flows![inv.id][0].date, 1000, 'Bonus, March'], [today(), -250.5, undefined],
    ]);
    // Contribution rows don't add history entries of their own.
    expect(plan.data.snapshots[b.id].length).toBe(src.snapshots[inv.id].length);
  });

  it('re-importing an export does not double them', () => {
    const { src, inv } = withFlows();
    const csv = toCSV(exportRows(src, 'history'));
    const once = planImport(src, csv).data;
    const twice = planImport(once, csv).data;
    expect(twice.flows![inv.id].map((f) => f.amount)).toEqual([1000, -250.5]);
  });

  it('reads a contribution-only sheet and rejects them on non-investment accounts', () => {
    const csv = 'Date;Account;Institution;Contribution;Note\n01.03.2025;Depot;Broker;500,00;Sparplan\n01.03.2025;Giro;Bank;100;x\n02.03.2025;Depot;Broker;abc;\n';
    const bad = planImport(emptyData(), csv);
    expect(bad.errors.some((e) => e.includes('non-zero number'))).toBe(true);
    const giro = planImport(emptyData(), 'Date,Account,Account Type,Contribution\n2025-03-01,Giro,Cash,100\n');
    expect(giro.errors[0]).toMatch(/only be recorded for investment accounts/);
    const ok = planImport(emptyData(), 'Date;Account;Institution;Contribution;Note\n01.03.2025;Depot;Broker;500,00;Sparplan\n');
    expect(ok.errors).toEqual([]);
    const depot = ok.data.accounts[0];
    expect(depot.category).toBe('investment');
    expect(ok.data.flows![depot.id]).toMatchObject([{ date: '2025-03-01', amount: 500, note: 'Sparplan' }]);
  });
});
