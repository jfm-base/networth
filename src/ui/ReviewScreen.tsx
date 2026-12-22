import { useMemo, useState } from 'react';
import { type SeriesPoint } from '../core/calc';
import { formatDate } from '../core/dates';
import { money, pct } from '../core/format';
import { reviewYears, yearReview, type YearReview } from '../core/review';
import { ASSET_CLASSES, ASSET_CLASS_LABEL, CATEGORY_LABEL, isLiability } from '../core/types';
import { useFx } from '../state/fx';
import { useData } from '../state/store';
import { AreaChart } from './charts';
import { AllocBar, Avatar, shareOrDownload, toast, CardHead } from './common';
import { Icon } from './icons';
import { reviewImage } from './reviewImage';

const signedMoney = (v: number) => `${v >= 0 ? '+' : '−'}${money(Math.abs(v))}`;
const tone = (v: number, invert = false) => (Math.abs(v) < 0.005 ? 'muted' : (v > 0) !== invert ? 'pos' : 'neg');

export function ReviewScreen({ year: asked }: { year?: number }) {
  const data = useData();
  const fx = useFx();
  const years = reviewYears(data);
  const year = asked && years.includes(asked) ? asked : years[0];
  const r = useMemo(() => (year ? yearReview(data, year, fx) : null), [data, year, fx]);
  const [scrub, setScrub] = useState<SeriesPoint | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [sharing, setSharing] = useState(false);

  if (!r) return <div className="empty"><h2>Nothing to review yet</h2><p>Your year in review fills in as you record balances.</p></div>;

  const share = async () => {
    setSharing(true);
    try {
      const blob = await reviewImage(r, { hideAmounts: !!data.settings.hideAmounts, dark: document.documentElement.dataset.theme === 'dark' || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches) });
      await shareOrDownload(`net-worth-${r.year}-in-review.png`, blob, 'image/png');
    } catch (e) { toast((e as Error).message || 'Could not create the image'); }
    finally { setSharing(false); }
  };

  const nw = r.netWorth;
  const shown = scrub ?? r.series[r.series.length - 1];
  const sinceLabel = r.startedLate ? `since ${formatDate(r.start, false)}` : 'since Jan 1';
  const rows = showAll ? r.accounts : r.accounts.slice(0, 6);
  const allocTotal = (d: typeof r.allocation.start) => ASSET_CLASSES.reduce((s, c) => s + d[c], 0);
  const aS = allocTotal(r.allocation.start), aE = allocTotal(r.allocation.end);

  return (
    <>
      {years.length > 1 && (
        <div className="chips" role="tablist" style={{ marginBottom: 4 }}>
          {years.map((y) => <a key={y} className={`chip ${y === r.year ? 'on' : ''}`} href={`#/review/${y}`} role="tab" aria-selected={y === r.year}>{y}</a>)}
        </div>
      )}
      <div className="hero">
        <div className="label">{scrub ? formatDate(scrub.date) : `${r.year} in review · net worth${r.isCurrent ? ' so far' : ''}`}</div>
        <div className="value num amt-p">{money(shown.value)}</div>
        {!scrub && (
          <div className="change">
            <span className={tone(nw.change)}><span className="num amt-p">{signedMoney(nw.change)}</span>{nw.pct !== null && <span className="num"> ({pct(Math.abs(nw.pct))})</span>}</span>
            <span className="period">{sinceLabel}</span>
          </div>
        )}
      </div>
      <AreaChart points={r.series} onScrub={setScrub} />
      <div style={{ height: 12 }} />

      <div className="card">
        <CardHead id="rev-glance"><h2>The year at a glance</h2><span className="muted" style={{ fontSize: 13 }}>{formatDate(r.start, false)} – {formatDate(r.end, false)}</span></CardHead>
        <div className="card-pad" style={{ paddingTop: 0 }}>
          <div className="growth-rows">
            <div className="growth-row"><span>Net worth {r.startedLate ? 'at the start' : 'on Jan 1'}</span><span /><span className="num amt-p">{money(nw.start)}</span></div>
            <div className="growth-row"><span>Assets</span><span /><span className={`num amt-p ${tone(r.assets.end - r.assets.start)}`}>{signedMoney(r.assets.end - r.assets.start)}</span></div>
            <div className="growth-row"><span>Debts</span><span /><span className={`num amt-p ${tone(r.debts.end - r.debts.start, true)}`}>{signedMoney(r.debts.end - r.debts.start)}</span></div>
            <div className="growth-row total"><span>Net worth {r.isCurrent ? 'today' : 'on Dec 31'}</span><span /><span className="num amt-p">{money(nw.end)}</span></div>
          </div>
        </div>
      </div>

      {r.invest && (
        <div className="card">
          <CardHead id="rev-investments"><h2>Investments</h2></CardHead>
          <div className="card-pad" style={{ paddingTop: 0 }}>
            <p className="growth-lede">
              You put in <b className="num amt-p">{signedMoney(r.invest.contributions)}</b>
              {Math.abs(r.invest.added) >= 0.005 && <>, added accounts worth <b className="num amt-p">{money(r.invest.added)}</b>,</>} and markets {r.invest.growth >= 0 ? 'added' : 'took away'}{' '}
              <b className={`num amt-p ${tone(r.invest.growth)}`}>{money(Math.abs(r.invest.growth))}</b>.
            </p>
            <div className="growth-rows">
              <div className="growth-row"><span>Start</span><span /><span className="num amt-p">{money(r.invest.startValue)}</span></div>
              <div className="growth-row"><span>Money put in</span><span /><span className="num amt-p">{signedMoney(r.invest.contributions)}</span></div>
              {Math.abs(r.invest.added) >= 0.005 && <div className="growth-row"><span>Accounts added</span><span /><span className="num amt-p">{signedMoney(r.invest.added)}</span></div>}
              <div className="growth-row"><span>Market growth</span><span /><span className={`num amt-p ${tone(r.invest.growth)}`}>{signedMoney(r.invest.growth)}</span></div>
              <div className="growth-row total"><span>End</span><span /><span className="num amt-p">{money(r.invest.endValue)}</span></div>
            </div>
            {r.invest.returnPct !== null && <p className="hint" style={{ margin: '10px 2px 0' }}>Return for the year: <b className={tone(r.invest.returnPct)}>{pct(r.invest.returnPct)}</b>, weighted for when money went in.</p>}
            {r.invest.partial && data.settings.contributionsSince && <p className="hint" style={{ margin: '8px 2px 0' }}>Contributions are recorded from {formatDate(data.settings.contributionsSince)}; before that, money you added counts as growth.</p>}
          </div>
        </div>
      )}

      <div className="card">
        <CardHead id="rev-highlights"><h2>Highlights</h2></CardHead>
        <div className="highlights">
          <Highlight icon="up" title="High point" value={money(r.high.value)} sub={formatDate(r.high.date)} />
          {r.best && <Highlight icon="star" title="Biggest gain" value={signedMoney(r.best.change)} sub={r.best.account.name} good />}
          {r.worst && <Highlight icon="down" title="Biggest fall" value={signedMoney(r.worst.change)} sub={r.worst.account.name} bad />}
          {r.debtPaid >= 0.005 && <Highlight icon="check" title="Debt paid down" value={money(r.debtPaid)} sub={r.debtAdded >= 0.005 ? `${money(r.debtAdded)} new debt` : 'across all debts'} good />}
          {r.accountsAdded > 0 && <Highlight icon="plus" title="New accounts" value={String(r.accountsAdded)} sub="started tracking" plain />}
        </div>
      </div>

      {aE > 0 && (
        <div className="card">
          <CardHead id="rev-allocation"><h2>Allocation</h2><span className="muted" style={{ fontSize: 13 }}>investments</span></CardHead>
          <div className="card-pad" style={{ paddingTop: 0 }}>
            <div className="alloc-compare"><span>{r.startedLate ? 'Start' : 'Jan 1'}</span><AllocBar dollars={r.allocation.start} /></div>
            <div className="alloc-compare"><span>{r.isCurrent ? 'Today' : 'Dec 31'}</span><AllocBar dollars={r.allocation.end} /></div>
            <div className="alloc-table">
              {ASSET_CLASSES.filter((c) => r.allocation.start[c] > 0 || r.allocation.end[c] > 0).map((c) => {
                const p0 = aS ? r.allocation.start[c] / aS : 0, p1 = aE ? r.allocation.end[c] / aE : 0;
                const d = (p1 - p0) * 100;
                return (
                  <div key={c} className="alloc-trow">
                    <span className="swatch" style={{ background: `var(--c-${c})` }} />
                    <span className="name">{ASSET_CLASS_LABEL[c]}</span>
                    <span className="num muted">{pct(p0, 0)}</span>
                    <span className="num">→ {pct(p1, 0)}</span>
                    <span className={`num pts ${Math.abs(d) < 0.5 ? 'muted' : ''}`}>{Math.abs(d) < 0.5 ? '—' : `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(0)} pts`}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <div className="card">
        <CardHead id="rev-accounts"><h2>By account</h2><span className="muted" style={{ fontSize: 13 }}>change this year</span></CardHead>
        {rows.map((x) => {
          const liab = isLiability(x.account.category);
          return (
            <a key={x.account.id} className="row" href={`#/account/${x.account.id}`}>
              <Avatar name={x.account.institution || x.account.name} />
              <div className="main">
                <div className="title">{x.account.name}</div>
                <div className="subtitle"><span>{x.isNew ? 'New this year' : CATEGORY_LABEL[x.account.category]}</span></div>
              </div>
              <div className="end">
                <div className={`v num amt-p ${tone(x.change, liab)}`}>{signedMoney(x.change)}</div>
                <div className="s num amt-p">{money(x.start)} → {money(x.end)}</div>
              </div>
            </a>
          );
        })}
        {r.accounts.length > 6 && <button className="row link" style={{ justifyContent: 'center' }} onClick={() => setShowAll(!showAll)}>{showAll ? 'Show less' : `Show all ${r.accounts.length}`}</button>}
      </div>

      <button className="btn primary block" onClick={share} disabled={sharing}>
        <span style={{ width: 18, display: 'inline-grid' }}><Icon.share /></span>{sharing ? 'Creating image…' : 'Share as image'}
      </button>
      <p className="hint" style={{ textAlign: 'center', margin: '10px 0 0' }}>
        {data.settings.hideAmounts ? 'Amounts are hidden, so the image shows percentages only.' : 'Tip: turn on hide amounts (eye icon) to share percentages only.'}
      </p>
    </>
  );
}

function Highlight({ icon, title, value, sub, good, bad, plain }: { icon: 'up' | 'down' | 'star' | 'check' | 'plus'; title: string; value: string; sub: string; good?: boolean; bad?: boolean; plain?: boolean }) {
  const glyph = { up: '▲', down: '▼', star: '★', check: '✓', plus: '+' }[icon];
  return (
    <div className={`highlight ${good ? 'good' : bad ? 'bad' : ''}`}>
      <span className="hl-icon">{glyph}</span>
      <div className="hl-main"><div className="hl-title">{title}</div><div className="hl-sub">{sub}</div></div>
      <div className={`hl-value num ${plain ? '' : 'amt-p'}`}>{value}</div>
    </div>
  );
}

export type { YearReview };
