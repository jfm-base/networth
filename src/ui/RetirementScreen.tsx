import { useEffect, useMemo, useState } from 'react';
import { currencySymbol, inputNum, money0, parseNum, pct } from '../core/format';
import {
  BUCKETS, BUCKET_HINT, BUCKET_LABEL, afterTax, bucketAllocation, bucketTotals, currentAge, defaultPlan, planAccounts, readiness,
  splitOf, ssYearly, yearlySavings, type Buckets, type RetirementPlan, type TaxBucket,
} from '../core/retirement';
import { useFx } from '../state/fx';
import { useData, useStore } from '../state/store';
import { ProjectionChart, type ProjectionPoint } from './charts';
import { AllocBar, Avatar, Seg, Toggle, toast, CardHead } from './common';
import { CurrencySelect } from './forms';

const THIS_YEAR = new Date().getFullYear();

/** Number input that keeps what's typed and reports valid numbers (clamped). */
function NumField({ label, value, onChange, suffix, prefix, min = 0, max = Infinity, placeholder, optional, int }: {
  label: string; value: number | undefined; onChange: (n: number | undefined) => void;
  suffix?: string; prefix?: string; min?: number; max?: number; placeholder?: string; optional?: boolean; int?: boolean;
}) {
  const shown = value === undefined || (optional && !value) ? '' : inputNum(value);
  const [text, setText] = useState(shown);
  const [focused, setFocused] = useState(false);
  useEffect(() => { if (!focused) setText(shown); }, [shown, focused]);
  const set = (t: string) => {
    setText(t);
    if (t.trim() === '') { if (optional) onChange(undefined); return; }
    let n = parseNum(t);
    if (isNaN(n)) return;
    if (int) n = Math.round(n);
    // Out of range (often a number still being typed): wait for more.
    if (n < min || n > max) return;
    onChange(n);
  };
  return (
    <label className="field ret-field"><span className="lbl">{label}</span>
      <span className="ret-input">
        {prefix && <span className="pre">{prefix}</span>}
        <input className="input num" inputMode={int ? 'numeric' : 'decimal'} value={text} placeholder={placeholder}
          onFocus={() => setFocused(true)} onBlur={() => { setFocused(false); setText(shown); }} onChange={(e) => set(e.target.value)}
          style={{ paddingLeft: prefix ? 14 + prefix.length * 9 + 8 : undefined, paddingRight: suffix ? 14 + suffix.length * 8 + 6 : undefined }} />
        {suffix && <span className="suf">{suffix}</span>}
      </span>
    </label>
  );
}

const sym = currencySymbol;
const ageYear = (plan: RetirementPlan, age: number) => (plan.birthYear ? plan.birthYear + age : THIS_YEAR);

export function RetirementScreen() {
  const data = useData();
  const fx = useFx();
  const setSettings = useStore((s) => s.setSettings);
  const base = data.settings.baseCurrency || 'USD';
  const stored = data.settings.retirement;
  const draftDefaults = useMemo(() => {
    const p = defaultPlan(base);
    return { ...p, savings: { ...p.savings, split: splitOf(bucketTotals(planAccounts(data, p, fx))) } };
  }, [data, fx, base]);
  const plan: RetirementPlan = stored ?? draftDefaults;
  const update = (patch: Partial<RetirementPlan>) => setSettings({ retirement: { ...plan, ...patch } });
  const ccy = plan.currency;
  const usdRate = fx.rate('USD', ccy);

  const accts = useMemo(() => planAccounts(data, plan, fx), [data, plan, fx]);
  const start = useMemo(() => bucketTotals(accts), [accts]);
  const ready = !!plan.birthYear && (plan.spending > 0 || !!plan.targetOverride);
  const r = useMemo(() => (ready ? readiness(plan, start, usdRate) : null), [ready, plan, start, usdRate]);

  if (!ready || !r) return <Setup plan={plan} onSave={(p) => setSettings({ retirement: p })} start={start} />;

  const age = currentAge(plan);
  const retireAge = Math.max(age, plan.retireAge);
  const chartPts: ProjectionPoint[] = r.mid.points.map((p, i) => ({ age: p.age, year: p.year, mid: p.afterTax, low: r.low.points[i].afterTax, high: r.high.points[i].afterTax }));
  const statusText = { 'on-track': 'On track', close: 'Close', behind: 'Behind' }[r.status];
  const lastsText = (a: number | null) => (a === null ? `past ${plan.lifeAge}` : `age ${a}`);
  const totalNow = start.taxable + start.deferred + start.free;

  return (
    <>
      <div className="hero">
        <div className="label">Retirement readiness · in today's money</div>
        <div className="ret-hero">
          <div className="value num">{pct(r.funded, 0)}</div>
          <span className={`ret-status ${r.status}`}>{statusText}</span>
        </div>
        <div className="ret-sub">
          <span className="num amt-p">{money0(r.atRetire.mid, ccy)}</span> projected at {retireAge} after tax, vs. a <span className="num amt-p">{money0(r.target, ccy)}</span> target
        </div>
        <div className="ret-progress"><i className={r.status} style={{ width: `${Math.min(100, r.funded * 100)}%` }} /></div>
      </div>

      <ProjectionChart points={chartPts} retireAge={retireAge} target={r.target} ccy={ccy} />
      <div className="ret-legend">
        <span><i className="l-mid" />Expected ({pct(plan.growth / 100, 1)})</span>
        <span><i className="l-band" />{pct((plan.growth - plan.spread) / 100, 1)} to {pct((plan.growth + plan.spread) / 100, 1)}</span>
        <span><i className="l-target" />Target</span>
      </div>

      <div className="card ret-facts">
        <div className="ret-fact">
          <span>Ready to retire</span>
          <b>{r.readyAge === null ? `Not by ${plan.lifeAge}` : r.readyAge <= age ? 'Now' : `At ${r.readyAge} (${ageYear(plan, r.readyAge)})`}</b>
        </div>
        <div className="ret-fact">
          <span>To retire at {retireAge}</span>
          <b className="amt-p">{r.extraNeeded === 0 ? 'On track' : r.extraNeeded === null ? 'Lower the target or spending' : `Save ${money0(r.extraNeeded, ccy)} more a year`}</b>
        </div>
        <div className="ret-fact">
          <span>Money lasts</span>
          <b className={r.lasts.mid !== null ? 'neg' : ''}>{r.lasts.mid === null ? `Past ${plan.lifeAge}` : `Until age ${r.lasts.mid}`}</b>
        </div>
        <div className="ret-fact">
          <span>With {pct((plan.growth - plan.spread) / 100, 1)}–{pct((plan.growth + plan.spread) / 100, 1)} growth</span>
          <b className="muted-b">{r.lasts.low === r.lasts.high ? lastsText(r.lasts.low) : `${lastsText(r.lasts.low)} – ${lastsText(r.lasts.high)}`}</b>
        </div>
        <div className="ret-fact">
          <span>Before tax at {retireAge}</span>
          <b className="num amt-p">{money0(r.atRetireTotal, ccy)}</b>
        </div>
      </div>
      <p className="hint" style={{ margin: '0 6px 16px' }}>
        A projection, not a promise: it assumes the same return every year, spending in today's money, and the taxes below. The band shows ±{plan.spread} points of growth.
      </p>

      <div className="section-title">Plan</div>
      <div className="card card-pad">
        <div className="ret-grid">
          <NumField label="Birth year" value={plan.birthYear} int min={1920} max={THIS_YEAR} onChange={(n) => n && update({ birthYear: n })} />
          <NumField label="Retire at age" value={plan.retireAge} int min={age} max={plan.lifeAge - 1} onChange={(n) => n !== undefined && update({ retireAge: n })} />
          <NumField label="Plan to age" value={plan.lifeAge} int min={Math.max(age, plan.retireAge) + 1} max={120} onChange={(n) => n !== undefined && update({ lifeAge: n })} />
          <label className="field ret-field"><span className="lbl">Plan currency</span>
            <CurrencySelect value={ccy} onChange={(c) => update({ currency: c })} />
          </label>
        </div>
        <div className="ret-grid">
          <NumField label="Growth a year" value={plan.growth} suffix="%" min={-10} max={20} onChange={(n) => n !== undefined && update({ growth: n })} />
          <NumField label="Inflation" value={plan.inflation} suffix="%" min={-5} max={15} onChange={(n) => n !== undefined && update({ inflation: n })} />
          <NumField label="Range ±" value={plan.spread} suffix="pts" min={0} max={10} onChange={(n) => n !== undefined && update({ spread: n })} />
        </div>
        <p className="hint">Growth is before inflation (a stock-heavy mix has historically returned around 6–8% a year). Everything is shown in today's money.</p>
        <div className="ret-grid">
          <NumField label="Spending a year in retirement" value={plan.spending} prefix={sym(ccy)} onChange={(n) => n !== undefined && update({ spending: n })} />
          <NumField label="Withdrawal rate" value={plan.withdrawalRate} suffix="%" min={1} max={10} onChange={(n) => n !== undefined && update({ withdrawalRate: n })} />
        </div>
        <NumField label="Fixed target instead (optional)" value={plan.targetOverride} prefix={sym(ccy)} optional placeholder="Use spending and withdrawal rate" onChange={(n) => update({ targetOverride: n || undefined })} />
        <p className="hint">
          {plan.targetOverride
            ? 'The fixed target replaces the one from spending. Spending still decides how long the money lasts.'
            : <>Target: spending{plan.ss.enabled ? ' not covered by Social Security' : ''} ÷ withdrawal rate{plan.ss.enabled && plan.ss.startAge > retireAge ? ', plus the Social Security you go without until it starts' : ''}.</>}
        </p>
        <div className="ret-split-head"><span className="lbl">Tax on withdrawals in retirement</span></div>
        <div className="ret-grid">
          <NumField label="Tax-deferred" value={plan.taxDeferred} suffix="%" max={60} onChange={(n) => n !== undefined && update({ taxDeferred: n })} />
          <NumField label="Taxable" value={plan.taxTaxable} suffix="%" max={60} onChange={(n) => n !== undefined && update({ taxTaxable: n })} />
        </div>
        <p className="hint" style={{ marginBottom: 0 }}>Tax-free (Roth) money counts in full. For taxable accounts only the gains are taxed, so use a lower rate.</p>
      </div>

      <div className="section-title">Social Security</div>
      <div className="card">
        <div className="toggle-row" style={{ borderTop: 0 }}>
          <div><div style={{ fontWeight: 500 }}>Include Social Security</div><div className="hint" style={{ margin: '2px 0 0' }}>From your statement at ssa.gov</div></div>
          <Toggle label="Include Social Security" on={plan.ss.enabled} onChange={(v) => update({ ss: { ...plan.ss, enabled: v } })} />
        </div>
        {plan.ss.enabled && (
          <div className="card-pad" style={{ paddingTop: 4 }}>
            <div className="ret-grid">
              <NumField label="Monthly benefit" value={plan.ss.monthly} prefix="$" onChange={(n) => n !== undefined && update({ ss: { ...plan.ss, monthly: n } })} />
              <NumField label="Starting at age" value={plan.ss.startAge} int min={62} max={70} onChange={(n) => n !== undefined && update({ ss: { ...plan.ss, startAge: n } })} />
            </div>
            <p className="hint" style={{ marginBottom: 0 }}>
              In today's dollars{ccy !== 'USD' && <>, <span className="amt-p">{money0(ssYearly(plan, usdRate), ccy)}</span> a year at today's rate</>}. Benefits rise with inflation, so they stay level here. Taxes on them aren't modelled: if you expect to pay tax on them, enter a lower amount.
            </p>
          </div>
        )}
      </div>

      <div className="section-title">Yearly savings</div>
      <SavingsCard plan={plan} update={update} current={start} />

      <div className="section-title">Tax buckets</div>
      <div className="card">
        <CardHead id="ret-buckets">
          <div><h2>Where your money is</h2><div className="sub muted">After-tax value now: <span className="num amt-p">{money0(afterTax(start, plan), ccy)}</span></div></div>
          <div className="right"><div className="big num amt-p">{money0(totalNow, ccy)}</div></div>
        </CardHead>
        <div className="bucket-bar">
          {BUCKETS.filter((b) => start[b] > 0).map((b) => <i key={b} className={`bk-${b}`} style={{ flex: start[b] }} />)}
        </div>
        {[...BUCKETS].sort((x, y) => start[y] - start[x]).map((b) => {
          const alloc = bucketAllocation(data, accts, fx, b, ccy);
          return (
            <div key={b} className="row">
              <span className={`bucket-dot bk-${b}`} />
              <div className="main">
                <div className="title">{BUCKET_LABEL[b]}</div>
                <div className="subtitle"><span>{BUCKET_HINT[b]}</span></div>
                {start[b] > 0 && <div style={{ marginTop: 6 }}><AllocBar dollars={alloc} thin /></div>}
              </div>
              <div className="end">
                <div className="v num amt-p">{money0(start[b], ccy)}</div>
                <div className="s">{pct(totalNow ? start[b] / totalNow : 0, 0)}</div>
              </div>
            </div>
          );
        })}
        <p className="hint" style={{ margin: '4px 18px 14px' }}>
          The bars show each bucket's asset mix. A common approach is to hold bonds in tax-deferred accounts and the highest-growth assets in tax-free ones.
        </p>
      </div>

      <div className="section-title">Accounts in the plan</div>
      <div className="card">
        {accts.length === 0 && <p className="hint" style={{ margin: 18 }}>Add investment accounts to include them in the plan.</p>}
        {[...accts].sort((x, y) => y.value - x.value).map((p) => {
          const set = (o: { include?: boolean; bucket?: TaxBucket }) =>
            update({ accounts: { ...plan.accounts, [p.account.id]: { include: p.include, bucket: p.bucket, ...o } } });
          return (
            <div key={p.account.id} className={`row ret-acct ${p.include ? '' : 'off'}`}>
              <Avatar name={p.account.institution || p.account.name} />
              <div className="main">
                <div className="title">{p.account.name}</div>
                <div className="subtitle">
                  <select className="bucket-select" value={p.bucket} disabled={!p.include} onChange={(e) => set({ bucket: e.target.value as TaxBucket })} aria-label={`Tax bucket for ${p.account.name}`}>
                    {BUCKETS.map((b) => <option key={b} value={b}>{BUCKET_LABEL[b]}</option>)}
                  </select>
                  <span className="num amt-p">{money0(p.value, ccy)}</span>
                </div>
              </div>
              <Toggle label={`Include ${p.account.name}`} on={p.include} onChange={(v) => set({ include: v })} />
            </div>
          );
        })}
        <p className="hint" style={{ margin: '10px 18px 14px' }}>Investment accounts count by default (529 plans don't). Turn on savings accounts you're keeping for retirement.</p>
      </div>
    </>
  );
}

function SavingsCard({ plan, update, current }: { plan: RetirementPlan; update: (p: Partial<RetirementPlan>) => void; current: Buckets }) {
  const s = plan.savings;
  const ccy = plan.currency;
  const set = (p: Partial<RetirementPlan['savings']>) => update({ savings: { ...s, ...p } });
  const splitTotal = BUCKETS.reduce((t, b) => t + (s.split[b] || 0), 0);
  const yearly = yearlySavings(plan);
  return (
    <div className="card card-pad">
      <Seg value={s.mode} onChange={(mode) => set({ mode })} options={[{ value: 'amount', label: 'Amount' }, { value: 'percent', label: '% of income' }]} />
      <div style={{ height: 14 }} />
      {s.mode === 'amount'
        ? <NumField label="Saved a year" value={s.amount} prefix={sym(ccy)} onChange={(n) => n !== undefined && set({ amount: n })} />
        : <div className="ret-grid">
            <NumField label="Income a year (gross)" value={s.income} prefix={sym(ccy)} onChange={(n) => n !== undefined && set({ income: n })} />
            <NumField label="Saved" value={s.percent} suffix="%" max={100} onChange={(n) => n !== undefined && set({ percent: n })} />
          </div>}
      {s.mode === 'percent' && <p className="hint">That's <b className="num amt-p">{money0(yearly, ccy)}</b> a year.</p>}
      <NumField label="Increase each year, above inflation" value={s.growth} suffix="%" min={-10} max={20} onChange={(n) => n !== undefined && set({ growth: n })} />
      <div className="ret-split-head">
        <span className="lbl">Where new savings go</span>
        <button className="link" style={{ fontSize: 13 }} onClick={() => { set({ split: splitOf(current) }); toast('Split set to your current mix'); }}>Use current mix</button>
      </div>
      <div className="ret-grid three">
        {BUCKETS.map((b) => (
          <NumField key={b} label={BUCKET_LABEL[b]} value={s.split[b]} suffix="%" max={100} onChange={(n) => n !== undefined && set({ split: { ...s.split, [b]: n } })} />
        ))}
      </div>
      <p className={`hint ${Math.abs(splitTotal - 100) > 0.01 ? 'neg' : ''}`} style={{ marginBottom: 0 }}>
        {Math.abs(splitTotal - 100) > 0.01
          ? `These add up to ${+splitTotal.toFixed(2)}%; they're scaled to 100%.`
          : 'Savings stop when you retire. E.g. a 401(k) and Roth IRA each year, the rest into a brokerage account.'}
      </p>
    </div>
  );
}

function Setup({ plan, onSave, start }: { plan: RetirementPlan; onSave: (p: RetirementPlan) => void; start: Buckets }) {
  const [p, setP] = useState(plan);
  const ok = !!p.birthYear && p.birthYear > 1900 && p.birthYear <= THIS_YEAR && (p.spending > 0 || !!p.targetOverride) && p.retireAge > 0;
  const total = start.taxable + start.deferred + start.free;
  return (
    <>
      <div className="hero">
        <div className="label">Retirement readiness</div>
        <div className="value" style={{ fontSize: 28 }}>Are you on track?</div>
      </div>
      <div className="card card-pad">
        <p className="growth-lede" style={{ marginTop: 0 }}>
          Project your {total > 0 ? <b className="num amt-p">{money0(total, p.currency)}</b> : 'investments'} forward with your savings, Social Security and taxes, and see when you can retire.
        </p>
        <div className="ret-grid">
          <NumField label="Birth year" value={p.birthYear} int min={1920} max={THIS_YEAR} placeholder="e.g. 1990" onChange={(n) => setP({ ...p, birthYear: n })} />
          <NumField label="Retire at age" value={p.retireAge} int min={30} max={90} onChange={(n) => n !== undefined && setP({ ...p, retireAge: n })} />
        </div>
        <NumField label="Yearly spending in retirement, in today's money" value={p.spending || undefined} prefix={sym(p.currency)} optional placeholder="e.g. 60000" onChange={(n) => setP({ ...p, spending: n ?? 0 })} />
        <NumField label="Saved a year until then" value={p.savings.amount || undefined} prefix={sym(p.currency)} optional placeholder="0" onChange={(n) => setP({ ...p, savings: { ...p.savings, mode: 'amount', amount: n ?? 0 } })} />
        <p className="hint">You can fine-tune growth, Social Security, taxes and which accounts count on the next screen.</p>
        <button className="btn primary block" disabled={!ok} onClick={() => onSave(p)}>Show my plan</button>
      </div>
    </>
  );
}
