import { formatDate } from '../core/dates';
import { compactMoney, money0, pct } from '../core/format';
import type { YearReview } from '../core/review';
import { ASSET_CLASSES, ASSET_CLASS_LABEL } from '../core/types';

const W = 1080, H = 1350;
const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif';

const palette = (dark: boolean) => dark
  ? { bg: '#0e0e0e', card: '#1a1a1a', text: '#efefef', text2: '#a0a0a0', hair: '#2a2a2a', pos: '#53c556', neg: '#ff7a70', line: '#4fb0e0', fill: 'rgba(79,176,224,0.22)', alloc: { equity: '#338ced', fixedIncome: '#e76624', cash: '#00a888', alternatives: '#d28e05' } }
  : { bg: '#f4f4f1', card: '#ffffff', text: '#191919', text2: '#6b6b6b', hair: '#ebebe7', pos: '#1a7f45', neg: '#c23a32', line: '#3b9ccf', fill: 'rgba(59,156,207,0.18)', alloc: { equity: '#257de0', fixedIncome: '#f47230', cash: '#00b894', alternatives: '#f2a600' } };

const rrect = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
};

/** A shareable 1080×1350 summary card. With hideAmounts, only percentages appear. */
export async function reviewImage(r: YearReview, opts: { hideAmounts: boolean; dark: boolean }): Promise<Blob> {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const c = cv.getContext('2d')!;
  const p = palette(opts.dark);
  const amt = (s: string) => (opts.hideAmounts ? '•••' : s);
  const signed = (v: number) => `${v >= 0 ? '+' : '−'}${compactMoney(Math.abs(v))}`;

  c.fillStyle = p.bg; c.fillRect(0, 0, W, H);
  const pad = 72;

  // Title
  c.fillStyle = p.text2; c.font = `600 34px ${FONT}`;
  c.fillText(`${formatDate(r.start, false)} – ${formatDate(r.end)}`, pad, 120);
  c.fillStyle = p.text; c.font = `800 76px ${FONT}`;
  c.fillText(`${r.year} in review`, pad, 205);

  // Net worth card
  rrect(c, pad - 24, 250, W - 2 * (pad - 24), 520, 40); c.fillStyle = p.card; c.fill();
  c.fillStyle = p.text2; c.font = `500 32px ${FONT}`;
  c.fillText(r.isCurrent ? 'Net worth so far' : 'Net worth', pad + 16, 316);
  c.fillStyle = p.text; c.font = `750 100px ${FONT}`;
  c.fillText(opts.hideAmounts ? (r.netWorth.pct !== null ? `${r.netWorth.change >= 0 ? '+' : '−'}${pct(Math.abs(r.netWorth.pct))}` : '—') : money0(r.netWorth.end), pad + 12, 422);
  const up = r.netWorth.change >= 0;
  c.fillStyle = up ? p.pos : p.neg; c.font = `650 38px ${FONT}`;
  const changeText = opts.hideAmounts
    ? `${up ? '▲' : '▼'} for the year`
    : `${up ? '▲' : '▼'} ${money0(Math.abs(r.netWorth.change))}${r.netWorth.pct !== null ? ` (${pct(Math.abs(r.netWorth.pct))})` : ''} ${r.startedLate ? 'since the start' : 'since Jan 1'}`;
  c.fillText(changeText, pad + 16, 480);

  // Sparkline
  const sx = pad + 16, sw = W - 2 * (pad + 16), sy = 520, sh = 210;
  const vals = r.series.map((s) => s.value);
  let min = Math.min(...vals), max = Math.max(...vals);
  if (max - min < 1e-6) { min -= 1; max += 1; }
  const X = (i: number) => sx + (i / Math.max(1, vals.length - 1)) * sw;
  const Y = (v: number) => sy + (1 - (v - min) / (max - min)) * sh;
  c.beginPath(); vals.forEach((v, i) => (i ? c.lineTo(X(i), Y(v)) : c.moveTo(X(i), Y(v))));
  c.lineTo(X(vals.length - 1), sy + sh + 10); c.lineTo(sx, sy + sh + 10); c.closePath();
  c.fillStyle = p.fill; c.fill();
  c.beginPath(); vals.forEach((v, i) => (i ? c.lineTo(X(i), Y(v)) : c.moveTo(X(i), Y(v))));
  c.strokeStyle = p.line; c.lineWidth = 6; c.lineJoin = 'round'; c.lineCap = 'round'; c.stroke();

  // Stat tiles
  const tiles: { k: string; v: string; color?: string }[] = [];
  if (r.invest) {
    if (Math.abs(r.invest.contributions) >= 0.005) tiles.push({ k: 'Money put in', v: amt(signed(r.invest.contributions)) });
    tiles.push({ k: 'Market growth', v: amt(signed(r.invest.growth)), color: r.invest.growth >= 0 ? p.pos : p.neg });
    if (r.invest.returnPct !== null) tiles.push({ k: 'Investment return', v: pct(r.invest.returnPct), color: r.invest.returnPct >= 0 ? p.pos : p.neg });
  }
  if (r.debtPaid >= 0.005) tiles.push({ k: 'Debt paid down', v: amt(compactMoney(r.debtPaid)), color: p.pos });
  if (tiles.length < 4) tiles.push({ k: 'High point', v: amt(compactMoney(r.high.value)) });
  const tw = (W - 2 * (pad - 24) - 24) / 2, th = 170;
  tiles.slice(0, 4).forEach((t, i) => {
    const x = pad - 24 + (i % 2) * (tw + 24), y = 800 + Math.floor(i / 2) * (th + 24);
    rrect(c, x, y, tw, th, 32); c.fillStyle = p.card; c.fill();
    c.fillStyle = p.text2; c.font = `500 30px ${FONT}`; c.fillText(t.k, x + 36, y + 58);
    c.fillStyle = t.color ?? p.text; c.font = `750 56px ${FONT}`; c.fillText(t.v, x + 36, y + 128);
  });

  // Allocation bar
  const tot = ASSET_CLASSES.reduce((s, k) => s + r.allocation.end[k], 0);
  if (tot > 0) {
    const by = 1200, bx = pad - 24, bw = W - 2 * (pad - 24);
    let x = bx;
    c.save(); rrect(c, bx, by, bw, 22, 11); c.clip();
    for (const k of ASSET_CLASSES) {
      const w = (r.allocation.end[k] / tot) * bw;
      if (w <= 0) continue;
      c.fillStyle = p.alloc[k]; c.fillRect(x, by, w, 22); x += w;
    }
    c.restore();
    c.font = `500 26px ${FONT}`;
    let lx = bx;
    for (const k of ASSET_CLASSES) {
      if (r.allocation.end[k] <= 0) continue;
      const label = `${ASSET_CLASS_LABEL[k]} ${pct(r.allocation.end[k] / tot, 0)}`;
      c.fillStyle = p.alloc[k]; c.beginPath(); c.arc(lx + 9, by + 62, 9, 0, Math.PI * 2); c.fill();
      c.fillStyle = p.text2; c.fillText(label, lx + 26, by + 71);
      lx += c.measureText(label).width + 60;
    }
  }

  c.fillStyle = p.text2; c.font = `500 24px ${FONT}`;
  c.textAlign = 'right'; c.fillText('Net Worth', W - pad, H - 28);

  return new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('Could not create the image'))), 'image/png'));
}
