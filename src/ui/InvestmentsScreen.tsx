import { useMemo, useState } from 'react';
import {
  accountCcy, accountValue, accountValueBase, activeAccounts, aggregateHoldings, allocationNow, allocationSeries, changeOf, series, type SeriesPoint,
} from '../core/calc';
import { formatDate, timeAgo, type Range } from '../core/dates';
import { money, pct, shares as fmtShares } from '../core/format';
import { ASSET_CLASSES, ASSET_CLASS_LABEL, type AssetClass } from '../core/types';
import { useFx } from '../state/fx';
import { useData } from '../state/store';
import { AllocationHistory, AreaChart, Donut } from './charts';
import { AllocBar, Avatar, ChangeLine, Money, RangePicker, badge, CardHead } from './common';
import { TargetCard } from './TargetCard';
import { CashGoalCard } from './CashGoalCard';
import { cashPosition } from '../core/cashGoal';
import { GrowthCard } from './Contributions';
import { contributedSeries, growthSummary } from '../core/returns';

export function InvestmentsScreen({ range, setRange, onAdd, onRefresh, refreshing }: {
  range: Range; setRange: (r: Range) => void; onAdd: () => void; onRefresh: () => void; refreshing: boolean;
}) {
  const data = useData();
  const fx = useFx();
  const [scrub, setScrub] = useState<SeriesPoint | null>(null);
  const [selected, setSelected] = useState<AssetClass | null>(null);
  const [showAll, setShowAll] = useState(false);
  const inv = useMemo(() => activeAccounts(data).filter((a) => a.category === 'investment'), [data]);
  const pts = useMemo(() => series(data, inv, range, { fx }), [data, inv, range, fx]);
  const alloc = useMemo(() => allocationNow(data, inv, fx), [data, inv, fx]);
  const allocHist = useMemo(() => allocationSeries(data, inv, range, fx), [data, inv, range, fx]);
  const top = useMemo(() => aggregateHoldings(data, inv, fx), [data, inv, fx]);
  const growth = useMemo(() => growthSummary(data, inv, range, { fx }), [data, inv, range, fx]);
  const cash = useMemo(() => cashPosition(data, fx), [data, fx]);
  const hasFlows = inv.some((a) => (data.flows?.[a.id]?.length ?? 0) > 0);
  const putIn = useMemo(() => (hasFlows ? contributedSeries(data, inv, range, { fx }) : undefined), [data, inv, range, fx, hasFlows]);

  if (!inv.length) {
    return (
      <div className="empty">
        <h2>No investment accounts yet</h2>
        <p>Add a brokerage, IRA, 401(k) or 529 account to see your asset allocation across equities, fixed income, cash and alternatives.</p>
        <button className="btn primary block" onClick={onAdd}>Add investment account</button>
      </div>
    );
  }

  const total = pts[pts.length - 1]?.value ?? 0;
  const allocTotal = ASSET_CLASSES.reduce((s, c) => s + alloc[c], 0);
  const autoCount = data.holdings.filter((h) => h.priceSource === 'auto' && h.symbol && inv.some((a) => a.id === h.accountId)).length;
  const holdingsShown = showAll ? top : top.slice(0, 8);

  return (
    <>
      <div className="hero">
        <div className="label">{scrub ? formatDate(scrub.date) : 'Investments · excludes bank accounts'}</div>
        <div className="value num amt-p">{money(scrub ? scrub.value : total)}</div>
        <ChangeLine change={scrub ? changeOf([pts[0], scrub]) : changeOf(pts)} range={range} />
      </div>
      <AreaChart points={pts} onScrub={setScrub} reference={putIn} referenceLabel="Put in" />
      {putIn && <div className="chart-legend"><i /> Value without growth: start value plus money put in</div>}
      <RangePicker value={range} onChange={setRange} />

      <GrowthCard g={growth} range={range} />

      {autoCount > 0 && (
        <div className="banner">
          <div style={{ flex: 1 }}>
            {data.settings.finnhubKey
              ? <>Prices updated <b>{timeAgo(data.settings.lastPriceRefresh)}</b> for {autoCount} auto-priced holding{autoCount > 1 ? 's' : ''}.</>
              : <>Add a free Finnhub API key in <a className="link" href="#/settings">Settings</a> to update {autoCount} ticker price{autoCount > 1 ? 's' : ''} automatically.</>}
          </div>
          {data.settings.finnhubKey && <button className="btn small" onClick={onRefresh} disabled={refreshing}>{refreshing ? 'Updating…' : 'Refresh'}</button>}
        </div>
      )}

      <div className="card">
        <CardHead id="inv-allocation"><h2>Asset allocation</h2></CardHead>
        <Donut dollars={alloc} selected={selected} onSelect={setSelected} />
        {[...ASSET_CLASSES].sort((x, y) => alloc[y] - alloc[x]).map((c) => (
          <button key={c} className={`legend-row ${selected && selected !== c ? 'dim' : ''}`} onClick={() => setSelected(selected === c ? null : c)}>
            <span className="swatch" style={{ background: `var(--c-${c})` }} />
            <span className="name">{ASSET_CLASS_LABEL[c]}</span>
            <span className="p num">{pct(allocTotal ? alloc[c] / allocTotal : 0)}</span>
            <span className="d num amt-p">{money(alloc[c])}</span>
          </button>
        ))}
      </div>

      <TargetCard dollars={alloc} excessCash={cash.target > 0 && cash.gap < 0 ? -cash.gap : 0} />

      <CashGoalCard pos={cash} />

      <div className="card">
        <CardHead id="inv-alloc-history"><h2>Allocation over time</h2><span className="muted" style={{ fontSize: 13 }}>{range}</span></CardHead>
        <AllocationHistory points={allocHist} />
        <div className="stack-legend">
          {ASSET_CLASSES.map((c) => <span key={c}><i className="swatch" style={{ background: `var(--c-${c})` }} />{ASSET_CLASS_LABEL[c]}</span>)}
        </div>
      </div>

      <div className="card">
        <CardHead id="inv-accounts"><h2>By account</h2></CardHead>
        {[...inv].sort((x, y) => accountValueBase(data, y, fx) - accountValueBase(data, x, fx)).map((a) => {
          const v = accountValueBase(data, a, fx);
          const ccy = accountCcy(a);
          return (
            <button key={a.id} className="row" onClick={() => (location.hash = `#/account/${a.id}`)}>
              <Avatar name={a.institution || a.name} />
              <div className="main">
                <div className="title">{a.name}</div>
                <div className="subtitle"><span>{a.subtype}</span><AllocBar dollars={allocationNow(data, [a], fx)} thin /></div>
              </div>
              <div className="end">
                <div className="v"><Money v={v} /></div>
                <div className="s">{ccy !== fx.base && <span className="amt-p">{money(accountValue(data, a, fx), ccy)} · </span>}{pct(total ? v / total : 0)}</div>
              </div>
            </button>
          );
        })}
      </div>

      {top.length > 0 && (
        <div className="card">
          <CardHead id="inv-holdings"><h2>Holdings</h2><span className="muted" style={{ fontSize: 13 }}>combined across accounts</span></CardHead>
          {holdingsShown.map((h) => (
            <div key={h.key} className="row">
              <div className="avatar sym">{badge(h.symbol, h.name)}</div>
              <div className="main">
                <div className="title">{h.name}</div>
                <div className="subtitle">
                  <span className="num">{h.name === 'Cash' && h.price === 1 ? h.accounts.join(', ') : <>{fmtShares(h.shares)} sh{h.accounts.length > 1 ? ` · ${h.accounts.length} accounts` : ` · ${h.accounts[0]}`}</>}</span>
                </div>
              </div>
              <div className="end">
                <div className="v"><Money v={h.value} /></div>
                <div className="s">{pct(total ? h.value / total : 0)}</div>
              </div>
            </div>
          ))}
          {top.length > 8 && <button className="row link" style={{ justifyContent: 'center' }} onClick={() => setShowAll(!showAll)}>{showAll ? 'Show less' : `Show all ${top.length}`}</button>}
        </div>
      )}
    </>
  );
}
