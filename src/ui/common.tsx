import { useEffect, useState, useSyncExternalStore, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { allocationTotal, type AllocationDollars, type Change } from '../core/calc';
import { RANGES, RANGE_LABEL, type Range } from '../core/dates';
import { money, pct } from '../core/format';
import { ASSET_CLASSES, ASSET_CLASS_LABEL, type Allocation, type AssetClass } from '../core/types';
import { Icon } from './icons';

/** An amount, in the reporting currency unless `ccy` is given. */
export const Money = ({ v, ccy, className = '' }: { v: number; ccy?: string; className?: string }) => (
  <span className={`num amt-p ${className}`}>{money(v, ccy)}</span>
);

export function ChangeLine({ change, range, invert, ccy }: { change: Change; range: Range; invert?: boolean; ccy?: string }) {
  const up = change.amount >= 0;
  const good = invert ? !up : up;
  const flat = Math.abs(change.amount) < 0.005;
  return (
    <div className="change">
      <span className={flat ? 'muted' : good ? 'pos' : 'neg'} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        {!flat && <span style={{ width: 16, height: 16, display: 'inline-grid' }}>{up ? <Icon.up /> : <Icon.down />}</span>}
        <span className="amt num amt-p">{money(Math.abs(change.amount), ccy)}</span>
        {change.pct !== null && <span className="num">({pct(Math.abs(change.pct))})</span>}
      </span>
      <span className="period">{RANGE_LABEL[range]}</span>
    </div>
  );
}

export function RangePicker({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  return (
    <div className="ranges" role="tablist">
      {RANGES.map((r) => (
        <button key={r} className={r === value ? 'on' : ''} onClick={() => onChange(r)} role="tab" aria-selected={r === value}>{r}</button>
      ))}
    </div>
  );
}

const PALETTE = ['#1f5fae', '#3b8fd1', '#6b3fa0', '#0f7a5a', '#c2410c', '#b91c1c', '#0e7490', '#4d7c0f', '#9d174d', '#374151'];
const KNOWN_COLORS: Record<string, string> = { chase: '#1a5bb0', schwab: '#2f8fd6', 'charles schwab': '#2f8fd6', ally: '#5b2a6e', 'u.s. bank': '#c8102e', 'us bank': '#c8102e', citi: '#2b78c5', fidelity: '#3c8a2e', vanguard: '#96151d', 'american express': '#1e6fd0', amex: '#1e6fd0', 'wells fargo': '#c3191e', 'bank of america': '#d4001a', 'capital one': '#0e4b7c' };

export function Avatar({ name }: { name: string }) {
  const key = name.trim().toLowerCase();
  let hash = 0;
  for (const ch of key) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  const color = KNOWN_COLORS[key] ?? PALETTE[Math.abs(hash) % PALETTE.length];
  const initials = name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';
  return <div className="avatar" style={{ background: color }} aria-hidden>{initials}</div>;
}

/** Short label for a holding: its ticker, or initials of its name (e.g. "Target Date 2055 Trust" -> "TD"). */
export const badge = (symbol: string | undefined, name: string) => {
  if (symbol) return symbol.slice(0, 5).toUpperCase();
  if (name === 'Cash') return 'CASH';
  const words = name.replace(/[^A-Za-z0-9& ]/g, ' ').split(/\s+/).filter((w) => w && !/^\d+$/.test(w) && !['FUND', 'TRUST', 'INDEX', 'THE', 'OF'].includes(w.toUpperCase()));
  return (words.slice(0, 3).map((w) => w[0]).join('') || name.slice(0, 2)).toUpperCase();
};

export function AllocBar({ dollars, thin }: { dollars: AllocationDollars | Allocation; thin?: boolean }) {
  const total = ASSET_CLASSES.reduce((s, c) => s + (dollars[c] || 0), 0);
  if (!total) return <div className={`alloc-bar ${thin ? 'thin' : ''}`} style={{ background: 'var(--hair)' }} />;
  return (
    <div className={`alloc-bar ${thin ? 'thin' : ''}`} title={ASSET_CLASSES.map((c) => `${ASSET_CLASS_LABEL[c]} ${pct(dollars[c] / total, 0)}`).join(', ')}>
      {ASSET_CLASSES.filter((c) => dollars[c] > 0).map((c) => (
        <i key={c} style={{ flex: dollars[c] / total, background: `var(--c-${c})` }} />
      ))}
    </div>
  );
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, [onClose]);
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="sheet" role="dialog" aria-label={title}>
        <div className="grabber" />
        <div className="sheet-head">
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon.close /></button>
          <h3>{title}</h3>
          <div style={{ width: 38 }} />
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </>
  );
}

export function Seg<T extends string>({ value, options, onChange, wrap }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; wrap?: boolean;
}) {
  return (
    <div className={`seg ${wrap ? 'wrap' : ''}`}>
      {options.map((o) => (
        <button type="button" key={o.value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className={`toggle ${on ? 'on' : ''}`} onClick={() => onChange(!on)} />;
}

const PRESETS: { label: string; alloc: Partial<Allocation> }[] = [
  { label: '100% Equities', alloc: { equity: 100 } },
  { label: '100% Fixed Income', alloc: { fixedIncome: 100 } },
  { label: '100% Cash', alloc: { cash: 100 } },
  { label: '100% Alternatives', alloc: { alternatives: 100 } },
  { label: '90/10', alloc: { equity: 90, fixedIncome: 10 } },
  { label: '60/40', alloc: { equity: 60, fixedIncome: 40 } },
];

/** Edit a percentage split across asset classes. Must total 100. */
export function AllocationEditor({ value, onChange, classes = ASSET_CLASSES, label = 'Asset class split' }: {
  value: Allocation; onChange: (a: Allocation) => void; classes?: AssetClass[]; label?: string;
}) {
  const total = allocationTotal(value);
  const set = (c: AssetClass, raw: string) => {
    const n = raw === '' ? 0 : Math.max(0, Math.min(100, Number(raw)));
    if (!isNaN(n)) onChange({ ...value, [c]: n });
  };
  return (
    <div className="field">
      <span className="lbl">{label}</span>
      <div className="presets">
        {PRESETS.filter((p) => Object.keys(p.alloc).every((k) => classes.includes(k as AssetClass))).map((p) => (
          <button type="button" key={p.label} onClick={() => onChange({ equity: 0, fixedIncome: 0, cash: 0, alternatives: 0, ...p.alloc })}>{p.label}</button>
        ))}
      </div>
      <div className="alloc-grid">
        {classes.map((c) => (
          <label key={c} className="alloc-cell">
            <span className="swatch" style={{ background: `var(--c-${c})` }} />
            <span className="n">{ASSET_CLASS_LABEL[c]}</span>
            <input inputMode="decimal" value={value[c] ? String(value[c]) : ''} placeholder="0" onChange={(e) => set(c, e.target.value)} />
            <span className="muted">%</span>
          </label>
        ))}
      </div>
      <div className={`hint ${Math.abs(total - 100) > 0.01 ? 'err' : ''}`} style={{ marginTop: 8 }}>
        {Math.abs(total - 100) > 0.01 ? `Total is ${+total.toFixed(2)}%; it needs to add up to 100%.` : 'Adds up to 100%.'}
      </div>
    </div>
  );
}

interface ToastAction { label: string; run: () => void }
let toastTimer: number | undefined;
let pushToast: ((m: string, action?: ToastAction) => void) | null = null;
export const toast = (m: string, action?: ToastAction) => pushToast?.(m, action);
/** Toast with an Undo button, shown a little longer. */
export const toastUndo = (m: string, undo: () => void, done = 'Restored') =>
  toast(m, { label: 'Undo', run: () => { undo(); toast(done); } });
export function ToastHost() {
  const [msg, setMsg] = useState<{ m: string; action?: ToastAction } | null>(null);
  useEffect(() => {
    pushToast = (m, action) => {
      setMsg({ m, action });
      clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => setMsg(null), action ? 6000 : 2800);
    };
    return () => { pushToast = null; };
  }, []);
  if (!msg) return null;
  return (
    <div className={`toast ${msg.action ? 'has-action' : ''}`} role="status">
      {msg.m}
      {msg.action && <button className="toast-action" onClick={() => { const a = msg.action!; setMsg(null); a.run(); }}>{msg.action.label}</button>}
    </div>
  );
}

/** Share a file via the iOS share sheet (Save to Files, Mail, …), or download it elsewhere. */
export async function shareOrDownload(filename: string, text: BlobPart, type: string) {
  const file = new File([text], filename, { type });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.canShare?.({ files: [file] })) {
    try { await nav.share({ files: [file], title: filename }); return true; }
    catch (e) { if ((e as Error).name === 'AbortError') return false; }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return true;
}

/* ---------------- Passphrase prompt ---------------- */

/* ---------- Collapsible panes (remembered on this device) ---------- */

const COLLAPSE_KEY = 'nw-collapsed';
let collapsed: Set<string> = (() => { try { return new Set(JSON.parse(localStorage.getItem(COLLAPSE_KEY) ?? '[]')); } catch { return new Set(); } })();
const listeners = new Set<() => void>();
const toggleCollapsed = (id: string) => {
  collapsed = new Set(collapsed);
  if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id);
  try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...collapsed])); } catch { /* private mode */ }
  listeners.forEach((l) => l());
};
const subscribeCollapsed = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };

/** A pane's header. Tapping it (outside its buttons) folds the pane away. */
export function CardHead({ id, style, children }: { id: string; style?: CSSProperties; children: ReactNode }) {
  const set = useSyncExternalStore(subscribeCollapsed, () => collapsed);
  const shut = set.has(id);
  const onClick = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest('button:not(.card-head), a, input, select, label')) return;
    toggleCollapsed(id);
  };
  return (
    <div className={`card-head collapsible ${shut ? 'collapsed' : ''}`} style={style} onClick={onClick}
      role="button" tabIndex={0} aria-expanded={!shut} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleCollapsed(id); } }}>
      {children}
      <span className="chev" aria-hidden><Icon.chevron /></span>
    </div>
  );
}

let openPrompt: ((wrong: boolean, done: (v: string | null) => void) => void) | null = null;

/** Ask for a backup passphrase. Resolves null if cancelled. */
export const askPassphrase = (wrong: boolean): Promise<string | null> =>
  new Promise((resolve) => (openPrompt ? openPrompt(wrong, resolve) : resolve(null)));

export interface ChoiceOption<T extends string> { value: T; label: string; hint?: string; primary?: boolean }
let openChoice: ((req: { title: string; body: string; options: ChoiceOption<string>[]; done: (v: string | null) => void }) => void) | null = null;

/** Ask the user to pick one option. Resolves null if dismissed. */
export const askChoice = <T extends string>(title: string, body: string, options: ChoiceOption<T>[]): Promise<T | null> =>
  new Promise((resolve) => (openChoice ? openChoice({ title, body, options, done: (v) => resolve(v as T | null) }) : resolve(null)));

function ChoiceHost() {
  const [req, setReq] = useState<{ title: string; body: string; options: ChoiceOption<string>[]; done: (v: string | null) => void } | null>(null);
  useEffect(() => { openChoice = setReq; return () => { openChoice = null; }; }, []);
  if (!req) return null;
  const finish = (v: string | null) => { setReq(null); req.done(v); };
  return (
    <Sheet title={req.title} onClose={() => finish(null)}>
      <p className="hint" style={{ margin: '0 4px 16px' }}>{req.body}</p>
      {req.options.map((o) => (
        <button key={o.value} className={`btn block choice-btn ${o.primary ? 'primary' : ''}`} onClick={() => finish(o.value)}>
          <span>{o.label}</span>{o.hint && <small>{o.hint}</small>}
        </button>
      ))}
    </Sheet>
  );
}

export function PromptHost() {
  return <><PassphraseHost /><ChoiceHost /></>;
}

function PassphraseHost() {
  const [req, setReq] = useState<{ wrong: boolean; done: (v: string | null) => void } | null>(null);
  const [value, setValue] = useState('');
  useEffect(() => {
    openPrompt = (wrong, done) => { setValue(''); setReq({ wrong, done }); };
    return () => { openPrompt = null; };
  }, []);
  if (!req) return null;
  const finish = (v: string | null) => { setReq(null); req.done(v); };
  return (
    <Sheet title="Encrypted backup" onClose={() => finish(null)}>
      <p className="hint" style={{ margin: '0 4px 14px' }}>This backup is encrypted. Enter the backup passphrase to open it.</p>
      <form onSubmit={(e) => { e.preventDefault(); if (value) finish(value); }}>
        <label className="field"><span className="lbl">Passphrase</span>
          <input className="input" type="password" autoFocus autoComplete="current-password" value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        {req.wrong && <p className="hint err">That passphrase didn't work. Try again.</p>}
        <button className="btn primary block" disabled={!value}>Open backup</button>
      </form>
    </Sheet>
  );
}
