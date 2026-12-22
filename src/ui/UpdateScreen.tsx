import { useMemo, useState } from 'react';
import { accountCcy, accountValue, activeAccounts, holdingCcy, holdingsOf, round2, totals } from '../core/calc';
import { convert } from '../core/fx';
import { today } from '../core/dates';
import { timeAgo } from '../core/dates';
import { inputNum, money, parseNum, shares as fmtShares } from '../core/format';
import { isLiability, type Account, type Category, type Holding } from '../core/types';
import { getFx } from '../state/fx';
import { selectData, useStore } from '../state/store';
import { Avatar, Seg, badge } from './common';
import { MoneyInput } from './forms';
import { staleAccounts } from '../core/stale';

const ORDER: Category[] = ['cash', 'investment', 'property', 'credit', 'loan'];

/**
 * Step-by-step update: one screen per account, prefilled with the current
 * value, so a monthly update takes a minute. "No change" still records today's
 * value, which keeps history even and clears the reminder.
 */
export function UpdateScreen({ staleOnly }: { staleOnly?: boolean }) {
  // Fix the list and the starting totals when the flow opens.
  const [start] = useState(() => {
    const d = selectData(useStore.getState());
    const fx = getFx();
    const stale = staleOnly ? new Set(staleAccounts(d).map((s) => s.account.id)) : null;
    const accounts = ORDER.flatMap((c) => activeAccounts(d).filter((a) => a.category === c && (!stale || stale.has(a.id))));
    const flowIds = new Set(Object.values(d.flows ?? {}).flat().map((f) => f.id));
    return { accounts, before: totals(d, activeAccounts(d), fx), values: new Map(accounts.map((a) => [a.id, accountValue(d, a, fx)])), flowIds };
  });
  const [i, setI] = useState(0);
  const [changed, setChanged] = useState<Set<string>>(new Set());
  const accounts = start.accounts;

  if (!accounts.length) {
    return <div className="card card-pad" style={{ marginTop: 16 }}><p style={{ margin: 0 }}>{staleOnly ? 'All your accounts are up to date.' : 'Add an account first, then come back here to update balances.'}</p></div>;
  }
  if (i >= accounts.length) return <Summary before={start.before} values={start.values} flowIds={start.flowIds} accounts={accounts} changed={changed} onRestart={() => setI(0)} />;

  const a = accounts[i];
  const next = (didChange: boolean) => {
    if (didChange) setChanged((s) => new Set(s).add(a.id));
    setI(i + 1);
    window.scrollTo(0, 0);
  };

  return (
    <>
      <div className="update-progress" aria-label={`Step ${i + 1} of ${accounts.length}`}>
        <div style={{ width: `${(i / accounts.length) * 100}%` }} />
      </div>
      <div className="muted" style={{ fontSize: 13, margin: '10px 4px 12px' }}>{i + 1} of {accounts.length}</div>
      {a.tracking === 'holdings'
        ? <HoldingsStep key={a.id} account={a} onNext={next} />
        : <BalanceStep key={a.id} account={a} onNext={next} />}
      <div className="btn-row" style={{ marginTop: 12 }}>
        <button className="btn" disabled={i === 0} onClick={() => setI(i - 1)}>Back</button>
        <button className="btn" onClick={() => setI(accounts.length)}>Finish early</button>
      </div>
    </>
  );
}

function StepHeader({ account, updatedAt }: { account: Account; updatedAt?: string }) {
  return (
    <div className="update-head">
      <Avatar name={account.institution || account.name} />
      <div style={{ minWidth: 0 }}>
        <div className="title">{account.name}</div>
        <div className="muted" style={{ fontSize: 13 }}>{[account.institution, account.subtype].filter(Boolean).join(' · ')}{updatedAt ? ` · ${account.tracking === 'holdings' ? 'prices ' : ''}updated ${timeAgo(updatedAt)}` : ''}</div>
      </div>
    </div>
  );
}

function BalanceStep({ account, onNext }: { account: Account; onNext: (changed: boolean) => void }) {
  const ccy = accountCcy(account);
  const [value, setValue] = useState(inputNum(account.balance));
  const [flow, setFlow] = useState(noFlow);
  const v = parseNum(value);
  const valid = !isNaN(v) && v >= 0;
  const st = useStore.getState();
  const isInv = account.category === 'investment';
  const save = () => {
    if (!valid) return;
    const f = isInv ? flowAmount(flow, 0) : 0;
    if (f) st.addFlow({ accountId: account.id, date: today(), amount: f, source: 'update' });
    if (Math.abs(v - account.balance) < 0.005) { st.confirmAccount(account.id); onNext(!!f); }
    else { st.setBalance(account.id, v); onNext(true); }
  };
  return (
    <div className="card card-pad">
      <StepHeader account={account} updatedAt={account.balanceUpdatedAt} />
      <label className="field"><span className="lbl">{isLiability(account.category) ? 'Amount owed today' : 'Balance today'}</span>
        <MoneyInput value={value} onChange={setValue} ccy={ccy} />
      </label>
      <p className="hint">Was {money(account.balance, ccy)}.</p>
      {isInv && <FlowField value={flow} onChange={setFlow} suggestion={0} ccy={ccy} />}
      <div className="btn-row">
        <button className="btn" onClick={() => { st.confirmAccount(account.id); onNext(false); }}>No change</button>
        <button className="btn primary" disabled={!valid} onClick={save}>Save &amp; next</button>
      </div>
    </div>
  );
}

function HoldingsStep({ account, onNext }: { account: Account; onNext: (changed: boolean) => void }) {
  const holdings = useMemo(() => holdingsOf(selectData(useStore.getState()), account.id), [account.id]);
  const [edits, setEdits] = useState(() => new Map(holdings.map((h) => [h.id, { shares: inputNum(h.shares), price: inputNum(h.price) }])));
  const set = (id: string, k: 'shares' | 'price', v: string) => setEdits((m) => new Map(m).set(id, { ...m.get(id)!, [k]: v }));
  const parsed = holdings.map((h) => {
    const e = edits.get(h.id)!;
    return { h, shares: parseNum(e.shares), price: h.priceSource === 'manual' ? parseNum(e.price) : h.price };
  });
  const valid = parsed.every((p) => !isNaN(p.shares) && p.shares >= 0 && !isNaN(p.price) && p.price >= 0);
  const lastPriceAt = holdings.map((h) => h.priceUpdatedAt).filter(Boolean).sort().at(-1);
  const st = useStore.getState();
  const ccy = accountCcy(account);
  const [flow, setFlow] = useState(noFlow);
  // Shares bought minus sold, at today's price. Buying with cash already in the account
  // nets out (the cash holding goes down), so only new money remains.
  const fx = getFx();
  const suggestion = valid ? parsed.reduce((s, p) => s + convert(fx, (p.shares - p.h.shares) * p.price, holdingCcy(p.h, account), ccy), 0) : 0;

  const save = () => {
    if (!valid) return;
    const f = flowAmount(flow, suggestion);
    if (f) st.addFlow({ accountId: account.id, date: today(), amount: f, source: 'update' });
    let changed = !!f;
    for (const p of parsed) {
      const sharesChanged = Math.abs(p.shares - p.h.shares) > 1e-9;
      const priceChanged = Math.abs(p.price - p.h.price) > 1e-9;
      if (!sharesChanged && !priceChanged) continue;
      changed = true;
      const { id, ...rest } = p.h;
      st.upsertHolding({ ...rest, id, shares: p.shares, price: p.price, priceUpdatedAt: priceChanged ? new Date().toISOString() : p.h.priceUpdatedAt });
    }
    if (!parsed.some((p) => Math.abs(p.shares - p.h.shares) > 1e-9 || Math.abs(p.price - p.h.price) > 1e-9)) st.confirmAccount(account.id);
    onNext(changed);
  };

  return (
    <div className="card card-pad">
      <StepHeader account={account} updatedAt={lastPriceAt} />
      {!holdings.length && <p className="hint">No holdings yet. Add them from the account's page.</p>}
      {holdings.map((h) => <HoldingRow key={h.id} h={h} account={account} edit={edits.get(h.id)!} set={set} />)}
      <p className="hint" style={{ marginTop: 4 }}>Change shares after buying or selling. Ticker prices update automatically{holdings.some((h) => h.priceSource === 'manual') ? '; enter prices for the others' : ''}.</p>
      {holdings.length > 0 && <FlowField value={flow} onChange={setFlow} suggestion={suggestion} ccy={ccy} />}
      <div className="btn-row">
        <button className="btn" onClick={() => { st.confirmAccount(account.id); onNext(false); }}>No change</button>
        <button className="btn primary" disabled={!valid} onClick={save}>Save &amp; next</button>
      </div>
    </div>
  );
}

function HoldingRow({ h, account, edit, set }: { h: Holding; account: Account; edit: { shares: string; price: string }; set: (id: string, k: 'shares' | 'price', v: string) => void }) {
  const ccy = holdingCcy(h, account);
  return (
    <div className="update-holding">
      <div className="update-holding-name">
        <div className="avatar sym">{badge(h.symbol, h.name)}</div>
        <span className="title">{h.name}</span>
      </div>
      <div className="btn-row">
        <label className="field" style={{ margin: 0 }}><span className="lbl">Shares</span>
          <input className="input num" inputMode="decimal" value={edit.shares} onChange={(e) => set(h.id, 'shares', e.target.value)} />
        </label>
        {h.priceSource === 'manual'
          ? <label className="field" style={{ margin: 0 }}><span className="lbl">Price</span><MoneyInput value={edit.price} onChange={(v) => set(h.id, 'price', v)} ccy={ccy} /></label>
          : <div className="field" style={{ margin: 0 }}><span className="lbl">Price</span><div className="input readonly num">{money(h.price, ccy)}</div></div>}
      </div>
      <div className="muted" style={{ fontSize: 12, margin: '4px 4px 0' }}>Was {fmtShares(h.shares)} × {money(h.price, ccy)}</div>
    </div>
  );
}

function Summary({ before, values, flowIds, accounts, changed, onRestart }: {
  before: ReturnType<typeof totals>; values: Map<string, number>; flowIds: Set<string>; accounts: Account[]; changed: Set<string>; onRestart: () => void;
}) {
  const d = selectData(useStore.getState());
  const fx = getFx();
  const after = totals(d, activeAccounts(d), fx);
  const delta = after.netWorth - before.netWorth;
  // Contributions recorded in this update, in the reporting currency.
  const putIn = Object.values(d.flows ?? {}).flat().filter((f) => !flowIds.has(f.id))
    .reduce((s, f) => { const a = d.accounts.find((x) => x.id === f.accountId); return s + (a ? convert(fx, f.amount, accountCcy(a)) : 0); }, 0);
  const rows = accounts
    .map((a) => ({ a, from: values.get(a.id) ?? 0, to: accountValue(d, a, fx) }))
    .filter((r) => Math.abs(r.to - r.from) >= 0.005);
  return (
    <>
      <div className="card card-pad" style={{ marginTop: 16, textAlign: 'center' }}>
        <div className="muted" style={{ fontSize: 14 }}>All up to date</div>
        <div className="num" style={{ fontSize: 30, fontWeight: 700, margin: '6px 0' }}>{money(after.netWorth)}</div>
        <div className={delta >= 0 ? 'pos' : 'neg'} style={{ fontWeight: 600 }}>{delta >= 0 ? '+' : '−'}{money(Math.abs(delta))} in this update</div>
        {Math.abs(putIn) >= 0.01 && <div className="muted" style={{ fontSize: 14, marginTop: 4 }}>including {putIn >= 0 ? '' : '−'}{money(Math.abs(putIn))} you {putIn >= 0 ? 'put in' : 'took out'}</div>}
      </div>
      {rows.length > 0 && (
        <div className="card" style={{ marginTop: 12 }}>
          {rows.map(({ a, from, to }) => {
            const ccy = accountCcy(a);
            const good = isLiability(a.category) ? to < from : to > from;
            return (
              <div key={a.id} className="row">
                <div className="main"><div className="title">{a.name}</div><div className="subtitle">{money(from, ccy)} → {money(to, ccy)}</div></div>
                <div className={`end ${good ? 'pos' : 'neg'}`}>{to > from ? '+' : '−'}{money(Math.abs(to - from), ccy)}</div>
              </div>
            );
          })}
        </div>
      )}
      <p className="hint" style={{ textAlign: 'center', margin: '14px 0' }}>{changed.size} of {accounts.length} accounts changed. The reminder is cleared until next time.</p>
      <div className="btn-row">
        <button className="btn" onClick={onRestart}>Review again</button>
        <a className="btn primary" href="#/">Done</a>
      </div>
    </>
  );
}

/* ---------------- Money in / out ---------------- */

interface FlowInput { mode: 'none' | 'in' | 'out'; amount: string; touched: boolean }
const noFlow = (): FlowInput => ({ mode: 'none', amount: '', touched: false });

/** The signed amount to record: what was typed, or the suggestion if nothing was typed. */
const flowAmount = (f: FlowInput, suggestion: number): number => {
  if (!f.touched) return Math.abs(suggestion) >= 0.01 ? round2(suggestion) : 0;
  if (f.mode === 'none') return 0;
  const v = parseNum(f.amount);
  return isNaN(v) || v <= 0 ? 0 : f.mode === 'in' ? v : -v;
};

function FlowField({ value, onChange, suggestion, ccy }: { value: FlowInput; onChange: (f: FlowInput) => void; suggestion: number; ccy: string }) {
  const shown: FlowInput = value.touched ? value
    : Math.abs(suggestion) >= 0.01 ? { mode: suggestion > 0 ? 'in' : 'out', amount: inputNum(round2(Math.abs(suggestion))), touched: false } : noFlow();
  const set = (p: Partial<FlowInput>) => onChange({ ...shown, ...p, touched: true });
  return (
    <div className="flow-field">
      <div className="lbl">Money added or withdrawn since last time</div>
      <Seg value={shown.mode} onChange={(mode) => set({ mode })} options={[{ value: 'none', label: 'None' }, { value: 'in', label: 'Added' }, { value: 'out', label: 'Withdrew' }]} />
      {shown.mode !== 'none' && <div style={{ marginTop: 10 }}><MoneyInput value={shown.amount} onChange={(amount) => set({ amount })} ccy={ccy} /></div>}
      {Math.abs(suggestion) >= 0.01 && (
        <p className="hint" style={{ margin: '8px 2px 0' }}>
          {value.touched ? 'Shares changed by' : 'Filled in from your share changes:'} {suggestion > 0 ? '+' : '−'}{money(Math.abs(suggestion), ccy)}. Lower it if some came from reinvested dividends.
        </p>
      )}
    </div>
  );
}
