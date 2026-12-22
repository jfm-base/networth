import { useState } from 'react';
import { accountCcy } from '../core/calc';
import { formatDate, today, type Range } from '../core/dates';
import { inputNum, money, parseNum, pct } from '../core/format';
import { flowsOf, type GrowthSummary } from '../core/returns';
import type { Account, Flow } from '../core/types';
import { useData, useStore } from '../state/store';
import { Seg, Sheet, toast, toastUndo, CardHead } from './common';
import { MoneyInput } from './forms';

const RANGE_WORD: Record<Range, string> = { '1M': 'this month', '3M': 'in 3 months', '6M': 'in 6 months', YTD: 'this year', '1Y': 'in the last year', ALL: 'since the start' };
const signedMoney = (v: number, ccy?: string) => `${v >= 0 ? '+' : '−'}${money(Math.abs(v), ccy)}`;

/** "You put in X, markets added Y" for a period, with the return. */
export function GrowthCard({ g, range, ccy, title = 'Contributions vs. growth' }: { g: GrowthSummary; range: Range; ccy?: string; title?: string }) {
  const since = useStore((s) => s.settings.contributionsSince);
  const parts = [
    { key: 'c', label: 'Money put in', v: g.contributions, color: 'var(--text-2)' },
    ...(Math.abs(g.added) >= 0.005 ? [{ key: 'a', label: 'Accounts added', v: g.added, color: 'var(--text-3)' }] : []),
    { key: 'g', label: 'Market growth', v: g.growth, color: g.growth >= 0 ? 'var(--pos)' : 'var(--neg)' },
  ];
  const maxAbs = Math.max(1, ...parts.map((p) => Math.abs(p.v)));
  return (
    <div className="card">
      <CardHead id="growth"><h2>{title}</h2><span className="muted" style={{ fontSize: 13 }}>{range}</span></CardHead>
      <div className="card-pad" style={{ paddingTop: 0 }}>
        <p className="growth-lede">
          You put in <b className="num amt-p">{signedMoney(g.contributions, ccy)}</b> and markets {g.growth >= 0 ? 'added' : 'took away'}{' '}
          <b className={`num amt-p ${g.growth >= 0 ? 'pos' : 'neg'}`}>{money(Math.abs(g.growth), ccy)}</b> {RANGE_WORD[range]}.
        </p>
        <div className="growth-rows">
          <div className="growth-row"><span>Value on {formatDate(g.start)}</span><span className="num amt-p">{money(g.startValue, ccy)}</span></div>
          {parts.map((p) => (
            <div key={p.key} className="growth-row">
              <span>{p.label}</span>
              <span className="growth-bar"><i style={{ width: `${(Math.abs(p.v) / maxAbs) * 100}%`, background: p.color }} /></span>
              <span className="num amt-p" style={{ color: p.key === 'g' ? p.color : undefined }}>{signedMoney(p.v, ccy)}</span>
            </div>
          ))}
          <div className="growth-row total"><span>Value now</span><span className="num amt-p">{money(g.endValue, ccy)}</span></div>
        </div>
        {g.returnPct !== null && (
          <p className="hint" style={{ margin: '10px 2px 0' }}>
            Return: <b className={g.returnPct >= 0 ? 'pos' : 'neg'}>{pct(g.returnPct)}</b>
            {g.annualized !== null && <> ({pct(g.annualized)} a year)</>}, weighted for when money went in.
          </p>
        )}
        {g.partial && since && (
          <p className="hint" style={{ margin: '8px 2px 0' }}>Contributions are recorded from {formatDate(since)}. Before that, money you added counts as growth here.</p>
        )}
      </div>
    </div>
  );
}

/** Contributions and withdrawals of one investment account. */
export function FlowsCard({ account }: { account: Account }) {
  const data = useData();
  const ccy = accountCcy(account);
  const flows = [...flowsOf(data, account.id)].reverse();
  const [editing, setEditing] = useState<Flow | 'new' | null>(null);
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? flows : flows.slice(0, 6);
  const total = flows.reduce((s, f) => s + f.amount, 0);
  return (
    <div className="card">
      <CardHead id="contributions">
        <h2>Contributions</h2>
        <button className="link" style={{ fontSize: 14 }} onClick={() => setEditing('new')}>Add</button>
      </CardHead>
      {!flows.length && <p className="hint" style={{ margin: '0 16px 14px' }}>Record money you add or withdraw, so growth isn't mixed up with deposits. The update screen asks each time; you can also add past ones here.</p>}
      {shown.map((f) => (
        <button key={f.id} className="row" onClick={() => setEditing(f)}>
          <div className="main">
            <div className="title" style={{ fontSize: 15 }}>{f.amount >= 0 ? 'Added' : 'Withdrew'}{f.note ? ` · ${f.note}` : ''}</div>
            <div className="subtitle">{formatDate(f.date)}</div>
          </div>
          <div className={`end num amt-p ${f.amount >= 0 ? '' : 'neg'}`} style={{ fontWeight: 600 }}>{signedMoney(f.amount, ccy)}</div>
        </button>
      ))}
      {flows.length > 6 && <button className="row link" style={{ justifyContent: 'center' }} onClick={() => setShowAll(!showAll)}>{showAll ? 'Show less' : `Show all ${flows.length}`}</button>}
      {flows.length > 1 && <div className="row" style={{ cursor: 'default' }}><div className="main muted" style={{ fontSize: 14 }}>Net, all time</div><div className="end num amt-p" style={{ fontWeight: 600 }}>{signedMoney(total, ccy)}</div></div>}
      {editing && <FlowForm account={account} flow={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

export function FlowForm({ account, flow, onClose }: { account: Account; flow?: Flow; onClose: () => void }) {
  const ccy = accountCcy(account);
  const [dir, setDir] = useState<'in' | 'out'>(flow && flow.amount < 0 ? 'out' : 'in');
  const [value, setValue] = useState(flow ? inputNum(Math.abs(flow.amount)) : '');
  const [date, setDate] = useState(flow?.date ?? today());
  const [note, setNote] = useState(flow?.note ?? '');
  const v = parseNum(value);
  const valid = !isNaN(v) && v > 0 && !!date && date <= today();
  const st = useStore.getState();
  const save = () => {
    if (!valid) return;
    const amount = dir === 'in' ? v : -v;
    if (flow) st.updateFlow({ ...flow, amount, date, note: note.trim() || undefined });
    else st.addFlow({ accountId: account.id, amount, date, note: note.trim() || undefined, source: 'manual' });
    toast(flow ? 'Saved' : dir === 'in' ? 'Contribution recorded' : 'Withdrawal recorded');
    onClose();
  };
  return (
    <Sheet title={flow ? 'Edit entry' : 'Money in or out'} onClose={onClose}>
      <div className="field">
        <Seg value={dir} onChange={setDir} options={[{ value: 'in', label: 'Added' }, { value: 'out', label: 'Withdrew' }]} />
      </div>
      <label className="field"><span className="lbl">Amount</span>
        <MoneyInput value={value} onChange={setValue} ccy={ccy} autoFocus={!flow} />
      </label>
      <label className="field"><span className="lbl">Date</span>
        <input className="input" type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
      </label>
      <label className="field"><span className="lbl">Note (optional)</span>
        <input className="input" value={note} placeholder="e.g. 2026 IRA contribution" onChange={(e) => setNote(e.target.value)} />
      </label>
      <p className="hint">Only money moving in or out of the account. Dividends that stay invested are growth, not contributions.</p>
      <button className="btn primary block" disabled={!valid} onClick={save}>Save</button>
      {flow && (
        <button className="btn danger block" style={{ marginTop: 10 }} onClick={() => { toastUndo('Entry deleted', st.deleteFlow(account.id, flow.id)); onClose(); }}>Delete</button>
      )}
    </Sheet>
  );
}
