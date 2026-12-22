import { useState } from 'react';
import { INVESTED_CLASSES, investedDollars, investedTarget } from '../core/cashGoal';
import { allocationOf, allocationTotal, rebalance, type AllocationDollars } from '../core/calc';
import { money, parseNum } from '../core/format';
import { ASSET_CLASS_LABEL, type Allocation } from '../core/types';
import { useStore } from '../state/store';
import { AllocationEditor, Seg, Sheet, toast, CardHead } from './common';

/** 95 → "95", 94.74 → "94.7". */
const tp = (n: number) => (Math.abs(n - Math.round(n)) < 0.05 ? n.toFixed(0) : n.toFixed(1));
const pts = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)} pts`;

/** Target mix vs. actual, with the trades to get back to it. */
export function TargetCard({ dollars: all, excessCash = 0 }: { dollars: AllocationDollars; excessCash?: number }) {
  // Cash has its own goal: the target covers invested money only.
  const saved = useStore((s) => s.settings.targetAllocation);
  const target = investedTarget(saved);
  const oldCash = saved?.cash ?? 0;
  const dollars = investedDollars(all);
  const band = useStore((s) => s.settings.driftBand ?? 5);
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState<'rebalance' | 'new'>('rebalance');
  const [amount, setAmount] = useState('');

  if (!target) {
    return (
      <div className="card card-pad">
        <CardHead id="target" style={{ padding: 0, marginBottom: 6 }}><h2>Target allocation</h2></CardHead>
        <p className="hint" style={{ margin: '0 0 12px' }}>Set the mix you're aiming for across equities, fixed income and alternatives, e.g. 80/20, to see how far you've drifted and what to buy or sell. Cash has its own goal below.</p>
        <button className="btn block" onClick={() => setEditing(true)}>Set a target</button>
        {editing && <TargetEditor onClose={() => setEditing(false)} />}
      </div>
    );
  }

  const newMoney = mode === 'new' ? Math.max(0, parseNum(amount) || 0) : 0;
  const rows = rebalance(dollars, target, newMoney).filter((r) => r.targetPct > 0 || r.current > 0)
    .sort((x, y) => y.current - x.current || y.targetPct - x.targetPct);
  const worst = rows.reduce((w, r) => (Math.abs(r.drift) > Math.abs(w.drift) ? r : w), rows[0]);
  const off = rows.filter((r) => Math.abs(r.drift) > band);
  const trades = rows.filter((r) => Math.abs(r.trade) >= 1).sort((a, b) => b.trade - a.trade);

  return (
    <div className="card">
      <CardHead id="target">
        <h2>Target allocation</h2>
        <button className="link" style={{ fontSize: 14 }} onClick={() => setEditing(true)}>Edit</button>
      </CardHead>
      <div className={`drift-status ${off.length ? 'warn' : 'ok'}`}>
        {off.length
          ? <>{ASSET_CLASS_LABEL[worst.cls]} is <b>{Math.abs(worst.drift).toFixed(1)} points {worst.drift > 0 ? 'over' : 'under'}</b> target{off.length > 1 ? `, and ${off.length - 1} more outside the ±${band}-point band` : ` (band ±${band})`}.</>
          : <>Within ±{band} points of target. {worst && Math.abs(worst.drift) >= 0.5 ? `Largest drift: ${ASSET_CLASS_LABEL[worst.cls]} ${pts(worst.drift)}.` : ''}</>}
      </div>
      {oldCash > 0 && (
        <div className="drift-status" style={{ background: 'var(--card-2)' }}>
          Your target included {tp(oldCash)}% cash. Cash now has its own goal, so the rest was scaled up to 100%
          ({rows.filter((r) => r.targetPct > 0).map((r) => `${tp(r.targetPct)}% ${ASSET_CLASS_LABEL[r.cls].toLowerCase()}`).join(', ')}).{' '}
          <button className="link" onClick={() => setEditing(true)}>Set your target</button>
        </div>
      )}
      {rows.map((r) => (
        <div key={r.cls} className="drift-row">
          <div className="drift-top">
            <span className="swatch" style={{ background: `var(--c-${r.cls})` }} />
            <span className="name">{ASSET_CLASS_LABEL[r.cls]}</span>
            <span className="num muted">{r.currentPct.toFixed(1)}% <span style={{ opacity: 0.6 }}>/ {tp(r.targetPct)}%</span></span>
            <span className={`num drift-pts ${Math.abs(r.drift) > band ? 'warn' : ''}`}>{pts(r.drift)}</span>
          </div>
          <div className="drift-bar">
            <div className="fill" style={{ width: `${Math.min(100, r.currentPct)}%`, background: `var(--c-${r.cls})` }} />
            <div className="tick" style={{ left: `${Math.min(100, r.targetPct)}%` }} />
          </div>
        </div>
      ))}
      <div className="card-pad" style={{ paddingTop: 6 }}>
        <Seg value={mode} onChange={setMode} options={[{ value: 'rebalance', label: 'Rebalance' }, { value: 'new', label: 'Invest new money' }]} />
        {mode === 'new' && (
          <label className="field" style={{ marginTop: 12 }}><span className="lbl">Amount to invest</span>
            <input className="input num" inputMode="decimal" value={amount} placeholder="0" onChange={(e) => setAmount(e.target.value)} />
            {excessCash >= 1 && <button type="button" className="link" style={{ fontSize: 14, marginTop: 8 }} onClick={() => setAmount(String(Math.floor(excessCash)))}>Use {money(Math.floor(excessCash))} of cash above your cash goal</button>}
          </label>
        )}
        <div style={{ marginTop: 12 }}>
          {mode === 'new' && !newMoney
            ? <p className="hint" style={{ margin: 0 }}>Enter an amount to see where to put it. Only underweight classes get new money, so nothing is sold.</p>
            : trades.length
              ? trades.map((r) => (
                  <div key={r.cls} className="trade-row">
                    <span className={`trade-verb ${r.trade > 0 ? 'buy' : 'sell'}`}>{r.trade > 0 ? 'Buy' : 'Sell'}</span>
                    <span className="num amt-p" style={{ fontWeight: 600 }}>{money(Math.abs(r.trade))}</span>
                    <span className="muted">{ASSET_CLASS_LABEL[r.cls].toLowerCase()}</span>
                  </div>
                ))
              : <p className="hint" style={{ margin: 0 }}>Already on target.</p>}
          {mode === 'rebalance' && trades.length > 0 && <p className="hint" style={{ margin: '10px 0 0' }}>Percentages are of invested money across all investment accounts, not counting cash. Amounts are in your reporting currency. Consider taxes before selling in taxable accounts; rebalancing inside an IRA or 401(k) is usually tax-free.</p>}
        </div>
      </div>
      {editing && <TargetEditor onClose={() => setEditing(false)} />}
    </div>
  );
}

function TargetEditor({ onClose }: { onClose: () => void }) {
  const cur = investedTarget(useStore((s) => s.settings.targetAllocation));
  const curBand = useStore((s) => s.settings.driftBand ?? 5);
  const [value, setValue] = useState<Allocation>(cur ?? allocationOf({ equity: 80, fixedIncome: 20 }));
  const [band, setBand] = useState(String(curBand));
  const ok = Math.abs(allocationTotal(value) - 100) < 0.01;
  const set = useStore.getState().setSettings;
  return (
    <Sheet title="Target allocation" onClose={onClose}>
      <AllocationEditor value={value} onChange={setValue} classes={INVESTED_CLASSES} label="Mix of invested money" />
      <p className="hint" style={{ margin: '-6px 4px 14px' }}>Cash isn't part of the target: set a cash goal for your bank accounts and brokerage cash instead.</p>
      <div className="field"><span className="lbl">Flag a class when it drifts more than</span>
        <Seg value={band} onChange={setBand} options={[{ value: '3', label: '3 pts' }, { value: '5', label: '5 pts' }, { value: '10', label: '10 pts' }]} />
      </div>
      <button className="btn primary block" disabled={!ok} onClick={() => { set({ targetAllocation: value, driftBand: Number(band) }); toast('Target saved'); onClose(); }}>Save</button>
      {cur && <button className="btn block" style={{ marginTop: 10 }} onClick={() => { set({ targetAllocation: undefined }); toast('Target removed'); onClose(); }}>Remove target</button>}
    </Sheet>
  );
}
