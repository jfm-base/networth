import { useEffect, useMemo, useState, type PointerEvent as RPointerEvent } from 'react';
import type { AllocationDollars, AllocationPoint, SeriesPoint } from '../core/calc';
import { formatDate, formatMonth } from '../core/dates';
import { money0, money, pct } from '../core/format';
import { ASSET_CLASSES, ASSET_CLASS_LABEL, type AssetClass } from '../core/types';

/** Measures an element's width; a callback ref so it follows the element if it is swapped. */
const useWidth = <T extends HTMLElement>() => {
  const [el, setEl] = useState<T | null>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!el) return;
    setW(el.getBoundingClientRect().width);
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, w] as const;
};

/** Monotone cubic interpolation (no overshoot), as an SVG path. */
const monotonePath = (xs: number[], ys: number[]): string => {
  const n = xs.length;
  if (n === 0) return '';
  if (n === 1) return `M${xs[0]},${ys[0]}`;
  const dx: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) { dx.push(xs[i + 1] - xs[i]); m.push((ys[i + 1] - ys[i]) / (dx[i] || 1)); }
  const t: number[] = [m[0]];
  for (let i = 1; i < n - 1; i++) t.push(m[i - 1] * m[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i]));
  t.push(m[n - 2]);
  let d = `M${xs[0]},${ys[0]}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += `C${xs[i] + h},${ys[i] + t[i] * h} ${xs[i + 1] - h},${ys[i + 1] - t[i + 1] * h} ${xs[i + 1]},${ys[i + 1]}`;
  }
  return d;
};

interface AreaChartProps {
  points: SeriesPoint[];
  height?: number;
  /** Colour the line red (e.g. for a debts-only view). */
  negative?: boolean;
  onScrub?: (p: SeriesPoint | null) => void;
  /** Currency of the values (default: reporting currency). */
  ccy?: string;
  /** Optional second line on the same dates, e.g. money put in (drawn as steps). */
  reference?: SeriesPoint[];
  referenceLabel?: string;
}

/** Monarch-style area chart with touch scrubbing; the scrubbed point is reported to the hero number. */
export function AreaChart({ points, height = 210, negative, onScrub, ccy, reference, referenceLabel }: AreaChartProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const padTop = 16, padBottom = 14;

  const geo = useMemo(() => {
    if (!width || points.length < 2) return null;
    const vals = points.map((p) => p.value);
    const ref = reference && reference.length === points.length ? reference.map((p) => p.value) : null;
    const all = ref ? [...vals, ...ref] : vals;
    let min = Math.min(...all), max = Math.max(...all);
    if (max - min < 1e-6) { min -= 1; max += 1; }
    const span = max - min;
    min -= span * 0.06; max += span * 0.04;
    const xs = points.map((_, i) => (i / (points.length - 1)) * width);
    const y = (v: number) => padTop + (1 - (v - min) / (max - min)) * (height - padTop - padBottom);
    const ys = vals.map(y);
    const line = monotonePath(xs, ys);
    // Steps: money arrives on a date, it doesn't drift in.
    const refPath = ref ? ref.map((v, i) => (i ? `H${xs[i]}V${y(v)}` : `M0,${y(v)}`)).join('') : null;
    return { xs, ys, line, area: `${line}L${width},${height}L0,${height}Z`, base: ys[0], refPath };
  }, [points, width, height, reference]);

  const pick = (e: RPointerEvent) => {
    if (!geo) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = Math.max(0, Math.min(width, e.clientX - r.left));
    const i = Math.round((x / width) * (points.length - 1));
    setHover(i);
    onScrub?.(points[i]);
  };
  const clear = () => { setHover(null); onScrub?.(null); };

  const stroke = negative ? 'var(--line-neg)' : 'var(--line)';
  const fill = negative ? 'var(--line-neg-fill)' : 'var(--line-fill)';
  const gid = negative ? 'gneg' : 'gpos';

  if (points.length < 2) {
    return <div className="chart" ref={ref}><div className="chart-empty">Your chart fills in as you record balances over time.</div></div>;
  }

  const hx = hover !== null && geo ? geo.xs[hover] : 0;
  return (
    <div className="chart" ref={ref}
      onPointerDown={pick} onPointerMove={(e) => (e.pointerType === 'mouse' || e.buttons || hover !== null) && pick(e)}
      onPointerUp={clear} onPointerCancel={clear} onPointerLeave={clear}
      role="img" aria-label={`Chart from ${formatDate(points[0].date)} (${money0(points[0].value, ccy)}) to ${formatDate(points[points.length - 1].date)} (${money0(points[points.length - 1].value, ccy)})`}>
      <svg height={height} viewBox={`0 0 ${width || 1} ${height}`} preserveAspectRatio="none">
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={fill} />
            <stop offset="1" stopColor={fill} stopOpacity="0.15" />
          </linearGradient>
        </defs>
        {geo && <>
          {!geo.refPath && <line x1={0} x2={width} y1={geo.base} y2={geo.base} stroke="var(--hair-2)" strokeWidth={1.5} strokeDasharray="5 5" />}
          <path d={geo.area} fill={`url(#${gid})`} />
          {geo.refPath && <path d={geo.refPath} fill="none" stroke="var(--text-3)" strokeWidth={1.5} strokeDasharray="4 3" />}
          <path d={geo.line} fill="none" stroke={stroke} strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" />
          {hover !== null && <>
            <line x1={hx} x2={hx} y1={0} y2={height} stroke="var(--text-3)" strokeWidth={1} />
            <circle cx={hx} cy={geo.ys[hover]} r={5.5} fill={stroke} stroke="var(--bg)" strokeWidth={2.5} />
          </>}
        </>}
      </svg>
      {hover !== null && geo && (
        <div className="tooltip" style={{ top: 0, left: Math.min(Math.max(hx - 60, 8), width - 128) }}>
          <div style={{ opacity: 0.7 }}>{formatDate(points[hover].date)}</div>
          <div style={{ fontWeight: 600 }}>{money(points[hover].value, ccy)}</div>
          {reference?.[hover] && <div style={{ opacity: 0.75, fontSize: 12 }}>{referenceLabel ?? 'Reference'}: {money(reference[hover].value, ccy)}</div>}
        </div>
      )}
      <div className="axis"><span>{formatDate(points[0].date)}</span><span>{formatDate(points[points.length - 1].date)}</span></div>
    </div>
  );
}

/* ---------------- Donut ---------------- */

const arc = (cx: number, cy: number, r: number, a0: number, a1: number) => {
  const p = (a: number) => [cx + r * Math.sin(a), cy - r * Math.cos(a)];
  const [x0, y0] = p(a0), [x1, y1] = p(a1);
  return `M${x0},${y0}A${r},${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1},${y1}`;
};

export function Donut({ dollars, selected, onSelect, size = 220 }: {
  dollars: AllocationDollars; selected: AssetClass | null; onSelect: (c: AssetClass | null) => void; size?: number;
}) {
  const total = ASSET_CLASSES.reduce((s, c) => s + dollars[c], 0);
  const r = size / 2 - 16, cx = size / 2, cy = size / 2, sw = 26;
  const gap = 0.035; // radians, the surface gap between segments
  let a = 0;
  const segs = ASSET_CLASSES.filter((c) => dollars[c] > 0.005 * total).map((c) => {
    const frac = dollars[c] / total;
    const a0 = a, a1 = a + frac * Math.PI * 2;
    a = a1;
    return { c, frac, a0, a1 };
  });
  const sel = selected ? { c: selected, v: dollars[selected], p: total ? dollars[selected] / total : 0 } : null;
  return (
    <div className="donut-wrap">
      <svg width={size} height={size} role="img" aria-label="Asset allocation">
        {total === 0 && <circle cx={cx} cy={cy} r={r} fill="none" stroke="var(--hair)" strokeWidth={sw} />}
        {segs.map(({ c, a0, a1 }) => (
          <path key={c} d={segs.length === 1 ? arc(cx, cy, r, 0, Math.PI * 2 - 0.0001) : arc(cx, cy, r, a0 + gap / 2, a1 - gap / 2)}
            fill="none" stroke={`var(--c-${c})`} strokeWidth={selected === c ? sw + 8 : sw}
            opacity={selected && selected !== c ? 0.35 : 1} style={{ transition: 'all .2s', cursor: 'pointer' }}
            onClick={() => onSelect(selected === c ? null : c)} />
        ))}
      </svg>
      <div className="donut-center">
        <div>
          <div className="k">{sel ? ASSET_CLASS_LABEL[sel.c] : 'Invested'}</div>
          <div className="v num amt-p">{money0(sel ? sel.v : total)}</div>
          <div className="p">{sel ? pct(sel.p) : `${segs.length} asset class${segs.length === 1 ? '' : 'es'}`}</div>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Allocation over time: 100% stacked columns ---------------- */

export function AllocationHistory({ points }: { points: AllocationPoint[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const h = 150;
  const n = points.length;
  if (n < 2) return <div ref={ref} className="chart-empty" style={{ height: 120 }}>Allocation history appears after a few updates.</div>;
  const colGap = 6;
  const bw = width ? (width - colGap * (n - 1)) / n : 0;
  return (
    <div className="stack-chart" style={{ position: 'relative' }}>
      <div ref={ref} onPointerLeave={() => setHover(null)}>
        <svg width="100%" height={h} viewBox={`0 0 ${width || 1} ${h}`} role="img" aria-label="Allocation over time">
          {width > 0 && points.map((p, i) => {
            const x = i * (bw + colGap);
            let y = h;
            return (
              <g key={p.date} onPointerDown={() => setHover(i)} onPointerEnter={() => setHover(i)} opacity={hover !== null && hover !== i ? 0.5 : 1}>
                <rect x={x} y={0} width={bw} height={h} fill="transparent" />
                {p.total > 0 && ASSET_CLASSES.map((c) => {
                  const seg = (p.dollars[c] / p.total) * h;
                  if (seg < 0.5) return null;
                  y -= seg;
                  // 2px surface gap between stacked segments
                  return <rect key={c} x={x} y={y + 1} width={bw} height={Math.max(0, seg - 2)} rx={Math.min(3, bw / 4)} fill={`var(--c-${c})`} />;
                })}
              </g>
            );
          })}
        </svg>
        <div className="axis" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-3)', marginTop: 4 }}>
          <span>{formatMonth(points[0].date)}</span><span>Today</span>
        </div>
      </div>
      {hover !== null && width > 0 && (
        <div className="tooltip" style={{ top: -6, left: Math.min(Math.max(18 + hover * (bw + colGap) - 50, 8), width - 150) }}>
          <div style={{ opacity: 0.7 }}>{hover === n - 1 ? 'Today' : formatDate(points[hover].date)}</div>
          {ASSET_CLASSES.map((c) => (
            <div key={c}>{ASSET_CLASS_LABEL[c]}: <b>{pct(points[hover].total ? points[hover].dollars[c] / points[hover].total : 0, 0)}</b></div>
          ))}
        </div>
      )}
    </div>
  );
}
