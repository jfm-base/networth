import { useMemo, useState } from 'react';
import {
  accountCcy, accountChange, accountValue, accountValueBase, activeAccounts, byCategory, changeOf, round2, series, totals, type SeriesPoint,
} from '../core/calc';
import { formatDate, timeAgo, type Range } from '../core/dates';
import { money, pct } from '../core/format';
import { CATEGORY_LABEL, isLiability, type Account, type AppData, type Category } from '../core/types';
import { useFx } from '../state/fx';
import { useData, useStore } from '../state/store';
import type { Fx } from '../core/fx';
import { AreaChart } from './charts';
import { Avatar, ChangeLine, Money, RangePicker, CardHead } from './common';
import { Icon } from './icons';
import { DEFAULT_STALE_DAYS, daysSince, lastReviewed } from '../core/stale';
import { reviewYears } from '../core/review';

type Filter = 'net' | 'cash' | 'investment' | 'debts';
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'net', label: 'Net Worth' },
  { value: 'cash', label: 'Cash' },
  { value: 'investment', label: 'Investments' },
  { value: 'debts', label: 'Debts' },
];
const GROUP_ORDER: Category[] = ['cash', 'investment', 'property', 'credit', 'loan'];

export function NetWorthScreen({ onAdd, range, setRange }: { onAdd: (c?: Category) => void; range: Range; setRange: (r: Range) => void }) {
  const data = useData();
  const fx = useFx();
  const [filter, setFilter] = useState<Filter>('net');
  const [scrub, setScrub] = useState<SeriesPoint | null>(null);
  const [showClosed, setShowClosed] = useState(false);
  const active = activeAccounts(data);

  const scoped = useMemo(() => {
    if (filter === 'net') return active;
    if (filter === 'debts') return active.filter((a) => isLiability(a.category));
    return byCategory(active, filter);
  }, [active, filter]);

  // Debts are shown as positive "amount owed" in their own view.
  const pts = useMemo(() => {
    const s = series(data, scoped, range, { fx });
    return filter === 'debts' ? s.map((p) => ({ ...p, value: -p.value })) : s;
  }, [data, scoped, range, filter, fx]);
  const change = changeOf(pts);
  const t = totals(data, active, fx);
  const current = pts.length ? pts[pts.length - 1].value : 0;

  if (!data.accounts.length) return <Welcome onAdd={() => onAdd()} />;

  const closed = data.accounts.filter((a) => a.closed);
  return (
    <>
      <div className="chips" role="tablist">
        {FILTERS.map((f) => (
          <button key={f.value} className={`chip ${filter === f.value ? 'on' : ''}`} onClick={() => setFilter(f.value)} role="tab" aria-selected={filter === f.value}>{f.label}</button>
        ))}
      </div>
      <div className="hero">
        <div className="label">{scrub ? formatDate(scrub.date) : ''}</div>
        <div className="value num amt-p">{money(scrub ? scrub.value : current)}</div>
        <ChangeLine change={scrub ? changeOf([pts[0], scrub]) : change} range={range} invert={filter === 'debts'} />
      </div>
      <AreaChart points={pts} onScrub={setScrub} negative={filter === 'debts'} />
      <RangePicker value={range} onChange={setRange} />

      {filter === 'net' && (
        <div className="summary">
          <div className="card"><div className="k">Assets</div><div className="v"><Money v={t.assets} /></div></div>
          <div className="card"><div className="k">Liabilities</div><div className="v"><Money v={t.liabilities} /></div></div>
        </div>
      )}

      {GROUP_ORDER.filter((c) => scoped.some((a) => a.category === c)).map((c) => (
        <Group key={c} data={data} fx={fx} category={c} accounts={byCategory(scoped, c)} range={range} totals={t} />
      ))}

      {filter === 'net' && (
        <div className="btn-row" style={{ marginTop: 4 }}>
          <a className="btn" href="#/update">Update balances</a>
          <button className="btn" onClick={() => onAdd()}><span style={{ width: 18, display: 'inline-grid' }}><Icon.plus /></span>Add account</button>
        </div>
      )}

      {filter === 'net' && <ReviewLink data={data} />}

      {closed.length > 0 && filter === 'net' && (
        <>
          <button className="section-title link" style={{ display: 'block', textTransform: 'none', letterSpacing: 0 }} onClick={() => setShowClosed(!showClosed)}>
            {showClosed ? 'Hide' : 'Show'} {closed.length} closed account{closed.length > 1 ? 's' : ''}
          </button>
          {showClosed && (
            <div className="card">
              {closed.map((a) => <AccountRow key={a.id} data={data} fx={fx} a={a} />)}
            </div>
          )}
        </>
      )}
    </>
  );
}

function Group({ data, fx, category, accounts, range, totals: t }: {
  data: AppData; fx: Fx; category: Category; accounts: Account[]; range: Range; totals: ReturnType<typeof totals>;
}) {
  const liab = isLiability(category);
  const total = round2(accounts.reduce((s, a) => s + accountValueBase(data, a, fx), 0));
  const pts = series(data, accounts, range, { fx });
  const ch = changeOf(liab ? pts.map((p) => ({ ...p, value: -p.value })) : pts);
  const share = liab ? (t.liabilities ? total / t.liabilities : 0) : (t.assets ? total / t.assets : 0);
  const up = ch.amount >= 0;
  const good = liab ? !up : up;
  return (
    <div className="card">
      <CardHead id={`nw-${category}`}>
        <div>
          <h2>{CATEGORY_LABEL[category]}</h2>
          <div className="sub">
            <span className={Math.abs(ch.amount) < 0.005 ? 'muted' : good ? 'pos' : 'neg'}>
              <span className="num amt-p">{up ? '+' : '−'}{money(Math.abs(ch.amount))}</span>
              {ch.pct !== null && Math.abs(ch.amount) >= 0.005 && <span className="num"> ({pct(Math.abs(ch.pct))})</span>}
            </span>
            <span className="muted"> · {range}</span>
          </div>
        </div>
        <div className="right">
          <div className="big"><Money v={total} /></div>
          <div className="share">{pct(share, 0)} of {liab ? 'liabilities' : 'assets'}</div>
        </div>
      </CardHead>
      {[...accounts].sort((x, y) => accountValueBase(data, y, fx) - accountValueBase(data, x, fx)).map((a) => <AccountRow key={a.id} data={data} fx={fx} a={a} range={range} />)}
    </div>
  );
}

function AccountRow({ data, fx, a, range }: { data: AppData; fx: Fx; a: Account; range?: Range }) {
  const ccy = accountCcy(a);
  const foreign = ccy !== fx.base;
  const v = accountValue(data, a, fx);
  const ch = range ? accountChange(data, a, range, fx) : null;
  const updated = a.tracking === 'holdings'
    ? data.holdings.filter((h) => h.accountId === a.id).map((h) => h.priceUpdatedAt).sort().pop()
    : a.balanceUpdatedAt;
  const staleDays = data.settings.staleDays ?? DEFAULT_STALE_DAYS;
  const age = daysSince(lastReviewed(data, a));
  const stale = !!staleDays && !a.closed && age > staleDays;
  const util = a.category === 'credit' && a.creditLimit ? Math.min(1, v / a.creditLimit) : null;
  const liab = isLiability(a.category);
  return (
    <button className="row" onClick={() => (location.hash = `#/account/${a.id}`)}>
      <Avatar name={a.institution || a.name} />
      <div className="main">
        <div className="title">{a.name}{a.closed ? ' (closed)' : ''}</div>
        <div className="subtitle">
          {stale
            ? <span className="stale-tag"><i />Not updated in {age} days</span>
            : <span>{a.institution ? `${a.institution} · ` : ''}{a.subtype}</span>}
          {util !== null && <span className="util" title={`${pct(util, 0)} utilization`}><i style={{ width: `${util * 100}%`, background: util > 0.3 ? 'var(--neg)' : 'var(--pos)' }} /></span>}
        </div>
      </div>
      <div className="end">
        <div className="v"><Money v={v} ccy={ccy} /></div>
        <div className="s">
          {foreign
            ? <span className="amt-p">≈ {money(accountValueBase(data, a, fx))}</span>
            : ch && Math.abs(ch.amount) >= 0.005
            ? <span className={(ch.amount >= 0) !== liab ? 'pos' : 'neg'}><span className="amt-p">{ch.amount >= 0 ? '+' : '−'}{money(Math.abs(ch.amount), ccy)}</span></span>
            : timeAgo(updated)}
        </div>
      </div>
    </button>
  );
}

/** Entry to the year in review: last year during January, otherwise this year. */
function ReviewLink({ data }: { data: AppData }) {
  const years = reviewYears(data);
  if (!years.length) return null;
  const now = new Date();
  const year = now.getMonth() === 0 && years.includes(now.getFullYear() - 1) ? now.getFullYear() - 1 : now.getFullYear();
  return (
    <a className="card review-link" href={`#/review/${year}`}>
      <span className="review-badge">{year}</span>
      <span className="main"><b>Your {year} in review</b><span className="muted">Net worth, growth, highlights and allocation for the year</span></span>
      <span className="chev">›</span>
    </a>
  );
}

function Welcome({ onAdd }: { onAdd: () => void }) {
  const loadSample = useStore((s) => s.loadSample);
  return (
    <div className="empty">
      <h2>Track your net worth</h2>
      <p>Add your bank accounts, investment accounts and debts. Each update you make is saved by date, so your growth chart builds over time.</p>
      <button className="btn primary block" onClick={onAdd}>Add your first account</button>
      <button className="btn block" style={{ marginTop: 10 }} onClick={loadSample}>Explore with sample data</button>
      <p style={{ fontSize: 13, marginTop: 20 }}>Everything is stored on this device only. You can remove sample data later in Settings.</p>
    </div>
  );
}
