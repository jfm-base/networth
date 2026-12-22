import { useMemo, useState } from 'react';
import { accountCcy, accountValue, accountValueBase, allocationNow, changeOf, holdingCcy, holdingsOf, holdingValue, series, type SeriesPoint } from '../core/calc';
import { convert } from '../core/fx';
import { useFx } from '../state/fx';
import { formatDate, timeAgo, type Range } from '../core/dates';
import { money, pct, shares as fmtShares } from '../core/format';
import { ASSET_CLASSES, ASSET_CLASS_LABEL, isLiability, type Holding, type ISODate } from '../core/types';
import { useData } from '../state/store';
import { AreaChart } from './charts';
import { AllocBar, ChangeLine, Money, RangePicker, badge, CardHead } from './common';
import { AccountForm, BalanceForm, HoldingForm } from './forms';
import { FlowsCard, GrowthCard } from './Contributions';
import { contributedSeries, growthSummary } from '../core/returns';

export function AccountScreen({ id, range, setRange }: { id: string; range: Range; setRange: (r: Range) => void }) {
  const data = useData();
  const fx = useFx();
  const a = data.accounts.find((x) => x.id === id);
  const [scrub, setScrub] = useState<SeriesPoint | null>(null);
  const [sheet, setSheet] = useState<null | { kind: 'edit' } | { kind: 'balance'; entry?: { date: ISODate; value: number } } | { kind: 'holding'; holding?: Holding }>(null);
  const [showAllHistory, setShowAllHistory] = useState(false);

  const liab = a ? isLiability(a.category) : false;
  const pts = useMemo(() => (a ? series(data, [a], range, { fx, clipToFirst: true, native: true }).map((p) => ({ ...p, value: liab ? -p.value : p.value })) : []), [data, a, range, liab, fx]);
  const isInv = a?.category === 'investment';
  const growth = useMemo(() => (a && isInv ? growthSummary(data, [a], range, { fx, native: true }) : null), [data, a, isInv, range, fx]);
  const putIn = useMemo(() => (a && isInv && (data.flows?.[a.id]?.length ?? 0) > 0 ? contributedSeries(data, [a], range, { fx, native: true }) : undefined), [data, a, isInv, range, fx]);
  if (!a) return <div className="empty"><p>This account no longer exists.</p><a className="link" href="#/">Back</a></div>;

  const ccy = accountCcy(a);
  const foreign = ccy !== fx.base;
  const value = accountValue(data, a, fx);
  const inAcct = (h: Holding) => convert(fx, holdingValue(h), holdingCcy(h, a), ccy);
  const holdings = holdingsOf(data, a.id).sort((x, y) => inAcct(y) - inAcct(x));
  const history = [...(data.snapshots[a.id] ?? [])].reverse();
  const isHoldings = a.tracking === 'holdings';
  const alloc = a.category === 'investment' ? allocationNow(data, [a], fx, ccy) : null;
  const allocTotal = alloc ? ASSET_CLASSES.reduce((s, c) => s + alloc[c], 0) : 0;
  const change = changeOf(pts);

  return (
    <>
      <div className="hero" style={{ marginTop: 6 }}>
        <div className="label">{scrub ? formatDate(scrub.date) : `${a.institution ? a.institution + ' · ' : ''}${a.subtype}${a.closed ? ' · Closed' : ''}`}</div>
        <div className="value num amt-p">{money(scrub ? scrub.value : value, ccy)}</div>
        <ChangeLine change={scrub ? changeOf([pts[0], scrub]) : change} range={range} invert={liab} ccy={ccy} />
        {foreign && !scrub && <div className="muted amt-p" style={{ fontSize: 14, marginTop: 4 }}>≈ {money(accountValueBase(data, a, fx))} at today's rate</div>}
      </div>
      <AreaChart points={pts} onScrub={setScrub} negative={liab} ccy={ccy} reference={putIn} referenceLabel="Put in" />
      {putIn && <div className="chart-legend"><i /> Value without growth: start value plus money put in</div>}
      <RangePicker value={range} onChange={setRange} />

      <div className="actions">
        {isHoldings
          ? <button className="btn primary" onClick={() => setSheet({ kind: 'holding' })}>Add holding</button>
          : <button className="btn primary" onClick={() => setSheet({ kind: 'balance' })}>Update balance</button>}
        <button className="btn" onClick={() => setSheet({ kind: 'edit' })}>Edit account</button>
      </div>

      {a.category === 'credit' && a.creditLimit ? (
        <div className="card card-pad">
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, marginBottom: 8 }}>
            <span className="muted">Credit used</span>
            <span><b className="num">{pct(value / a.creditLimit, 0)}</b> <span className="muted">of <span className="amt-p">{money(a.creditLimit, ccy)}</span></span></span>
          </div>
          <div className="util" style={{ width: '100%', height: 8 }}><i style={{ width: `${Math.min(100, (value / a.creditLimit) * 100)}%`, background: value / a.creditLimit > 0.3 ? 'var(--neg)' : 'var(--pos)' }} /></div>
        </div>
      ) : null}

      {growth && growth.startValue + growth.endValue > 0 && <GrowthCard g={growth} range={range} ccy={ccy} />}
      {isInv && <FlowsCard account={a} />}

      {alloc && allocTotal > 0 && (
        <div className="card">
          <CardHead id="account-allocation"><h2>Allocation</h2></CardHead>
          <div style={{ padding: '0 18px 14px' }}><AllocBar dollars={alloc} /></div>
          {ASSET_CLASSES.filter((c) => alloc[c] > 0).sort((x, y) => alloc[y] - alloc[x]).map((c) => (
            <div key={c} className="legend-row">
              <span className="swatch" style={{ background: `var(--c-${c})` }} />
              <span className="name">{ASSET_CLASS_LABEL[c]}</span>
              <span className="p num">{pct(alloc[c] / allocTotal)}</span>
              <span className="d num amt-p">{money(alloc[c], ccy)}</span>
            </div>
          ))}
        </div>
      )}

      {isHoldings && (
        <div className="card">
          <CardHead id="account-holdings">
            <h2>Holdings</h2>
            <span className="muted" style={{ fontSize: 13 }}>{holdings.length} position{holdings.length === 1 ? '' : 's'}</span>
          </CardHead>
          {holdings.length === 0 && <div className="row muted" style={{ fontSize: 14 }}>No holdings yet. Add each fund or stock with its share count.</div>}
          {holdings.map((h) => {
            const v = holdingValue(h);
            const hc = holdingCcy(h, a);
            const gain = h.costBasis ? v - h.costBasis : null;
            return (
              <button key={h.id} className="row" onClick={() => setSheet({ kind: 'holding', holding: h })}>
                <div className="avatar sym">{badge(h.symbol, h.name)}</div>
                <div className="main">
                  <div className="title">{h.name}</div>
                  <div className="subtitle">
                    <span className="num">{h.name === 'Cash' && h.price === 1 ? 'Cash' : <>{fmtShares(h.shares)} × {money(h.price, hc)}</>}</span>
                    <AllocBar dollars={h.allocation} thin />
                  </div>
                </div>
                <div className="end">
                  <div className="v"><Money v={v} ccy={hc} /></div>
                  <div className="s">
                    {gain !== null
                      ? <span className={gain >= 0 ? 'pos' : 'neg'}><span className="amt-p">{gain >= 0 ? '+' : '−'}{money(Math.abs(gain), hc)}</span> ({pct(Math.abs(gain) / h.costBasis!)})</span>
                      : <>{h.priceSource === 'auto' ? 'Auto' : 'Manual'} · {timeAgo(h.priceUpdatedAt)}</>}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      <div className="card">
        <CardHead id="account-history">
          <h2>History</h2>
          <button className="link" style={{ fontSize: 14 }} onClick={() => setSheet({ kind: 'balance' })}>{isHoldings ? 'Add past value' : 'Add entry'}</button>
        </CardHead>
        {history.length === 0 && <div className="row muted" style={{ fontSize: 14 }}>No history yet.</div>}
        {(showAllHistory ? history : history.slice(0, 12)).map((s, i) => {
          const prev = history[i + 1];
          const d = prev ? s.value - prev.value : null;
          const fromHoldings = !!s.holdings;
          return (
            <button key={s.date} className="row" disabled={fromHoldings && isHoldings}
              onClick={() => !(fromHoldings && isHoldings) && setSheet({ kind: 'balance', entry: { date: s.date, value: s.value } })}>
              <div className="main">
                <div className="title" style={{ fontSize: 15 }}>{formatDate(s.date)}</div>
                <div className="subtitle">{fromHoldings ? `${s.holdings!.length} holdings recorded` : isHoldings ? 'Total only (backfilled)' : 'Balance entry'}</div>
              </div>
              <div className="end">
                <div className="v" style={{ fontSize: 15 }}><Money v={s.value} ccy={ccy} /></div>
                {d !== null && Math.abs(d) >= 0.005 && (
                  <div className={`s ${(d >= 0) !== liab ? 'pos' : 'neg'}`}><span className="amt-p">{d >= 0 ? '+' : '−'}{money(Math.abs(d), ccy)}</span></div>
                )}
              </div>
            </button>
          );
        })}
        {history.length > 12 && (
          <button className="row link" style={{ justifyContent: 'center' }} onClick={() => setShowAllHistory(!showAllHistory)}>
            {showAllHistory ? 'Show less' : `Show all ${history.length} entries`}
          </button>
        )}
      </div>
      {a.note && <div className="card card-pad muted" style={{ fontSize: 14, whiteSpace: 'pre-wrap' }}>{a.note}</div>}

      {sheet?.kind === 'edit' && <AccountForm account={a} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'balance' && <BalanceForm account={a} entry={sheet.entry} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'holding' && <HoldingForm accountId={a.id} holding={sheet.holding} onClose={() => setSheet(null)} />}
    </>
  );
}
