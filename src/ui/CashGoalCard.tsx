import { useState } from 'react';
import { cashPosition, type CashGoal, type CashPosition } from '../core/cashGoal';
import { money, parseNum } from '../core/format';
import { useFx } from '../state/fx';
import { useData, useStore } from '../state/store';
import { Avatar, Money, Seg, Sheet, Toggle, toast, CardHead } from './common';
import { MoneyInput } from './forms';

const MONTH_CHOICES = ['3', '6', '9', '12'];

/** Cash savings goal: bank accounts plus cash inside investment accounts. */
export function CashGoalCard({ pos }: { pos: CashPosition }) {
  const goal = useStore((s) => s.settings.cashGoal);
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);

  if (!goal) {
    return (
      <div className="card card-pad">
        <CardHead id="cash-goal" style={{ padding: 0, marginBottom: 6 }}><h2>Cash goal</h2></CardHead>
        <p className="hint" style={{ margin: '0 0 12px' }}>
          You hold <b className="amt-p">{money(pos.total)}</b> in cash: {money(pos.bank)} in bank accounts and {money(pos.brokerage)} inside investment accounts.
          Set a goal, such as an emergency fund of 6 months of expenses, to track it here and see what's left over to invest.
        </p>
        <button className="btn block" onClick={() => setEditing(true)}>Set a cash goal</button>
        {editing && <CashGoalEditor pos={pos} onClose={() => setEditing(false)} />}
      </div>
    );
  }

  const done = pos.gap <= 0;
  const fill = Math.min(1, pos.progress);
  const months = pos.monthly ? pos.total / pos.monthly : null;
  const included = pos.sources.filter((s) => s.included);

  return (
    <div className="card">
      <CardHead id="cash-goal">
        <h2>Cash goal</h2>
        <button className="link" style={{ fontSize: 14 }} onClick={() => setEditing(true)}>Edit</button>
      </CardHead>
      <div className="card-pad" style={{ paddingTop: 0 }}>
        <div className="cash-figures">
          <span className="num amt-p cash-have">{money(pos.total)}</span>
          <span className="muted"> of <span className="amt-p">{money(pos.target)}</span>{goal.mode === 'months' ? ` · ${goal.months ?? 6} months of expenses` : ''}</span>
        </div>
        <div className="cash-bar" role="progressbar" aria-valuenow={Math.round(pos.progress * 100)} aria-valuemin={0} aria-valuemax={100}>
          <div className="fill" style={{ width: `${fill * 100}%` }} />
          {pos.target > 0 && pos.brokerage > 0 && <div className="part" style={{ width: `${Math.min(fill, pos.brokerage / pos.target) * 100}%` }} />}
        </div>
        <div className="cash-legend muted">
          <span><i className="swatch" style={{ background: 'var(--c-cash)' }} />Bank <span className="amt-p">{money(pos.bank)}</span></span>
          <span><i className="swatch part" />Brokerage cash <span className="amt-p">{money(pos.brokerage)}</span></span>
        </div>
        <div className={`drift-status ${done ? 'ok' : 'warn'}`} style={{ margin: '12px 0 0' }}>
          {done
            ? <>Goal reached{pos.gap < -0.5 ? <>, with <b className="amt-p">{money(-pos.gap)}</b> more than you need. That could be invested.</> : '.'}</>
            : <><b className="amt-p">{money(pos.gap)}</b> to go ({Math.round(pos.progress * 100)}% there).</>}
          {months !== null && <> Covers <b>{months.toFixed(1)} months</b> of expenses.</>}
        </div>
      </div>
      {included.length > 0 && (
        <button className="row link" style={{ justifyContent: 'center' }} onClick={() => setOpen(!open)}>{open ? 'Hide accounts' : `Show ${included.length} account${included.length > 1 ? 's' : ''}`}</button>
      )}
      {open && included.map((s) => (
        <button key={s.account.id} className="row" onClick={() => (location.hash = `#/account/${s.account.id}`)}>
          <Avatar name={s.account.institution || s.account.name} />
          <div className="main">
            <div className="title">{s.account.name}</div>
            <div className="subtitle"><span>{s.kind === 'bank' ? s.account.subtype : `Cash in ${s.account.subtype}`}</span></div>
          </div>
          <div className="end"><div className="v"><Money v={s.value} /></div></div>
        </button>
      ))}
      {editing && <CashGoalEditor pos={pos} onClose={() => setEditing(false)} />}
    </div>
  );
}

function CashGoalEditor({ pos, onClose }: { pos: CashPosition; onClose: () => void }) {
  const fx = useFx();
  const cur = useStore((s) => s.settings.cashGoal);
  const set = useStore((s) => s.setSettings);
  const data = useData();
  // Amounts are entered in the reporting currency; an older goal in another currency is shown converted.
  const conv = (n?: number) => (n ? String(Math.round(cur && cur.currency !== fx.base ? n * fx.rate(cur.currency, fx.base) : n)) : '');
  const [mode, setMode] = useState<CashGoal['mode']>(cur?.mode ?? 'months');
  const [amount, setAmount] = useState(conv(cur?.amount));
  const [monthly, setMonthly] = useState(conv(cur?.monthly));
  const [months, setMonths] = useState(String(cur?.months ?? 6));
  const [exclude, setExclude] = useState<string[]>(cur?.exclude ?? []);

  const n = (s: string) => Math.max(0, parseNum(s) || 0);
  const draft: CashGoal = { mode, currency: fx.base, exclude, ...(mode === 'amount' ? { amount: n(amount) } : { monthly: n(monthly), months: Number(months) }) };
  const preview = cashPosition(data, fx, draft);
  const ok = preview.target > 0;
  const sources = pos.sources;

  return (
    <Sheet title="Cash goal" onClose={onClose}>
      <div className="field"><span className="lbl">Goal</span>
        <Seg value={mode} onChange={setMode} options={[{ value: 'months', label: 'Months of expenses' }, { value: 'amount', label: 'Fixed amount' }]} />
      </div>
      {mode === 'amount' ? (
        <label className="field"><span className="lbl">Cash to keep</span><MoneyInput value={amount} onChange={setAmount} ccy={fx.base} autoFocus /></label>
      ) : (
        <>
          <label className="field"><span className="lbl">Monthly expenses</span><MoneyInput value={monthly} onChange={setMonthly} ccy={fx.base} autoFocus /></label>
          <div className="field"><span className="lbl">Months to cover</span>
            <Seg value={months} onChange={setMonths} options={MONTH_CHOICES.map((m) => ({ value: m, label: m }))} />
          </div>
        </>
      )}
      {ok && <p className="hint" style={{ margin: '-4px 4px 14px' }}>Goal: <b className="amt-p">{money(preview.target)}</b>. You have <span className="amt-p">{money(preview.total)}</span> counted toward it.</p>}
      {sources.length > 0 && (
        <div className="field"><span className="lbl">Count cash in</span>
          <div className="pick-list">
            {sources.map((s) => {
              const on = !exclude.includes(s.account.id);
              return (
                <div key={s.account.id} className="pick-row">
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div>{s.account.name}</div>
                    <div className="muted" style={{ fontSize: 13 }}>{s.kind === 'bank' ? s.account.subtype : `Cash in ${s.account.subtype}`} · <span className="amt-p">{money(s.value)}</span></div>
                  </div>
                  <Toggle label={`Count ${s.account.name}`} on={on} onChange={(v) => setExclude(v ? exclude.filter((x) => x !== s.account.id) : [...exclude, s.account.id])} />
                </div>
              );
            })}
          </div>
          <p className="hint" style={{ margin: '8px 4px 0' }}>Brokerage cash is the part of each investment account classed as cash (money market funds, cash holdings).</p>
        </div>
      )}
      <button className="btn primary block" disabled={!ok} onClick={() => { set({ cashGoal: draft }); toast('Cash goal saved'); onClose(); }}>Save</button>
      {cur && <button className="btn block" style={{ marginTop: 10 }} onClick={() => { set({ cashGoal: undefined }); toast('Cash goal removed'); onClose(); }}>Remove goal</button>}
    </Sheet>
  );
}
