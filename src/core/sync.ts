import { contentHash } from './github';
import { DEVICE_SETTINGS } from './io';
import { SAMPLE_PREFIX } from './sample';
import type { Account, AppData, Flow, Holding, Settings, Snapshot } from './types';

/**
 * Sync between devices through one file in the backup repository. Each device
 * keeps a copy of what it last synced (the "base") and merges three ways:
 * whatever only one side changed since the base wins; when both changed the
 * same field, the more recent edit wins; a deletion loses to an edit.
 */

/** Settings that stay on each device: secrets plus per-device preferences and bookkeeping. */
export const LOCAL_SETTINGS = [...DEVICE_SETTINGS, 'hideAmounts', 'theme', 'lastPriceRefresh', 'lastBackupAt', 'staleDismissedAt'] as const;
type LocalKey = (typeof LOCAL_SETTINGS)[number];

/** What is synced: real (non-sample) data and shared settings. */
export interface SharedData {
  accounts: Account[];
  holdings: Holding[];
  snapshots: Record<string, Snapshot[]>;
  flows: Record<string, Flow[]>;
  settings: Omit<Settings, LocalKey>;
}

const isSample = (id: string) => id.startsWith(SAMPLE_PREFIX);

export const sharedOf = (d: AppData): SharedData => {
  const settings: Record<string, unknown> = { ...d.settings };
  for (const k of LOCAL_SETTINGS) delete settings[k];
  return {
    accounts: d.accounts.filter((a) => !isSample(a.id)),
    holdings: d.holdings.filter((h) => !isSample(h.id) && !isSample(h.accountId)),
    snapshots: Object.fromEntries(Object.entries(d.snapshots).filter(([k, v]) => !isSample(k) && v?.length)),
    flows: Object.fromEntries(Object.entries(d.flows ?? {}).filter(([k, v]) => !isSample(k) && v?.length)),
    settings,
  };
};

/** JSON with sorted keys, so equal data always gives the same text. */
export const stableStringify = (v: unknown): string => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : stableStringify(x))).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(',')}}`;
};

export const sharedHash = (s: SharedData) => contentHash(stableStringify(s));

export const hasRealShared = (s: SharedData) => s.accounts.length > 0;

/* ---------------- Edit times ---------------- */

/** When each record was last changed on the device that changed it (ISO time), keyed like recordKeys. */
export type Stamps = Record<string, string>;

/** One key per record: a:account, h:holding, s:account|date, f:flow, k:setting. */
export const recordHashes = (s: SharedData): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const a of s.accounts) out[`a:${a.id}`] = contentHash(stableStringify(a));
  for (const h of s.holdings) out[`h:${h.id}`] = contentHash(stableStringify(h));
  for (const x of Object.values(s.snapshots).flat()) out[`s:${x.accountId}|${x.date}`] = contentHash(stableStringify(x));
  for (const f of Object.values(s.flows).flat()) out[`f:${f.id}`] = contentHash(stableStringify(f));
  for (const [k, v] of Object.entries(s.settings)) if (v !== undefined) out[`k:${k}`] = contentHash(stableStringify(v));
  return out;
};

export interface ChangeLog { hashes: Record<string, string>; stamps: Stamps }

/** Stamp every record that is new or different since the last look. */
export const noteChanges = (prev: ChangeLog | null, s: SharedData, now = new Date().toISOString()): ChangeLog => {
  const hashes = recordHashes(s);
  const stamps: Stamps = {};
  for (const [k, h] of Object.entries(hashes)) {
    const old = prev?.stamps[k];
    stamps[k] = prev && prev.hashes[k] === h ? old ?? '' : prev ? now : old ?? '';
    if (!stamps[k]) delete stamps[k];
  }
  return { hashes, stamps };
};

/* ---------------- Three-way merge ---------------- */

const same = (a: unknown, b: unknown) => (a === undefined || b === undefined ? a === b : stableStringify(a) === stableStringify(b));

/**
 * Merge one value. A change on one side wins. When both changed it differently, the more
 * recent edit wins (this device on a tie), and an edit beats a deletion.
 */
const pick = <T>(b: T | undefined, l: T | undefined, r: T | undefined, localNewer: boolean): T | undefined => {
  if (same(l, r)) return l;
  if (same(l, b)) return r;
  if (same(r, b)) return l;
  if (l === undefined) return r;
  if (r === undefined) return l;
  return localNewer ? l : r;
};

/** Records whose fields can be merged one by one (e.g. new shares here, new price there). */
const pickFields = <T extends object>(b: T | undefined, l: T | undefined, r: T | undefined, localNewer: boolean): T | undefined => {
  if (!b || !l || !r || same(l, b) || same(r, b)) return pick(b, l, r, localNewer);
  const out: Record<string, unknown> = {};
  const [bo, lo, ro] = [b, l, r] as Record<string, unknown>[];
  for (const k of new Set([...Object.keys(lo), ...Object.keys(ro)])) {
    const v = pick(bo[k], lo[k], ro[k], localNewer);
    if (v !== undefined) out[k] = v;
  }
  return out as T;
};

export interface MergeResult { data: SharedData; stamps: Stamps; conflicts: number }

export function merge3(base: SharedData | null, local: SharedData, remote: SharedData, ls: Stamps = {}, rs: Stamps = {}): MergeResult {
  const b = base ?? { accounts: [], holdings: [], snapshots: {}, flows: {}, settings: {} };
  let conflicts = 0;
  const stamps: Stamps = {};
  const newer = (key: string) => (ls[key] ?? '') >= (rs[key] ?? '');

  const mergeMaps = <T>(prefix: string, bm: Map<string, T>, lm: Map<string, T>, rm: Map<string, T>, order: string[], fields: boolean): Map<string, T> => {
    const out = new Map<string, T>();
    for (const k of new Set([...order, ...lm.keys(), ...rm.keys(), ...bm.keys()])) {
      const key = prefix + k;
      const bv = bm.get(k), lv = lm.get(k), rv = rm.get(k);
      if (!same(lv, rv) && !same(lv, bv) && !same(rv, bv)) conflicts++;
      const v = fields ? pickFields(bv as object | undefined, lv as object | undefined, rv as object | undefined, newer(key)) as T | undefined : pick(bv, lv, rv, newer(key));
      if (v === undefined) continue;
      out.set(k, v);
      const st = [ls[key], rs[key]].filter(Boolean).sort().pop();
      if (st) stamps[key] = st;
    }
    return out;
  };

  const accounts = [...mergeMaps('a:', byId(b.accounts), byId(local.accounts), byId(remote.accounts), local.accounts.map((a) => a.id), true).values()];
  const alive = new Set(accounts.map((a) => a.id));
  const holdings = [...mergeMaps('h:', byId(b.holdings), byId(local.holdings), byId(remote.holdings), local.holdings.map((h) => h.id), true).values()]
    .filter((h) => alive.has(h.accountId));
  const snapshots = group([...mergeMaps('s:', snapMap(b.snapshots), snapMap(local.snapshots), snapMap(remote.snapshots), [], false).values()].filter((s) => alive.has(s.accountId)));
  const flows = group([...mergeMaps('f:', flowMap(b.flows), flowMap(local.flows), flowMap(remote.flows), [], false).values()].filter((f) => alive.has(f.accountId)));
  const toMap = (o: object) => new Map(Object.entries(o).filter(([, v]) => v !== undefined));
  const settings = Object.fromEntries(mergeMaps('k:', toMap(b.settings), toMap(local.settings), toMap(remote.settings), [], false));

  for (const k of Object.keys(stamps)) {
    const [p, id] = [k.slice(0, 2), k.slice(2)];
    if ((p === 'h:' && !holdings.some((h) => h.id === id)) || (p === 's:' && !alive.has(id.split('|')[0])) || (p === 'f:' && !Object.values(flows).flat().some((f) => f.id === id))) delete stamps[k];
  }
  return { data: { accounts, holdings, snapshots, flows, settings }, stamps, conflicts };
}

const byId = <T extends { id: string }>(list: T[]) => new Map(list.map((x) => [x.id, x]));
const snapMap = (s: Record<string, Snapshot[]>) => new Map(Object.values(s).flat().map((x) => [`${x.accountId}|${x.date}`, x]));
const flowMap = (f: Record<string, Flow[]>) => new Map(Object.values(f).flat().map((x) => [x.id, x]));
const group = <T extends { accountId: string; date: string }>(items: T[]): Record<string, T[]> => {
  const out: Record<string, T[]> = {};
  for (const x of items) (out[x.accountId] ??= []).push(x);
  for (const k of Object.keys(out)) out[k].sort((a, b) => a.date.localeCompare(b.date));
  return out;
};

/** Put synced data into this device's data, keeping its local settings and any sample data. */
export const applyShared = (local: AppData, s: SharedData): AppData => {
  const keep: Record<string, unknown> = {};
  for (const k of LOCAL_SETTINGS) if (local.settings[k] !== undefined) keep[k] = local.settings[k];
  return {
    accounts: [...s.accounts, ...local.accounts.filter((a) => isSample(a.id))],
    holdings: [...s.holdings, ...local.holdings.filter((h) => isSample(h.id) || isSample(h.accountId))],
    snapshots: { ...s.snapshots, ...Object.fromEntries(Object.entries(local.snapshots).filter(([k]) => isSample(k))) },
    flows: { ...s.flows, ...Object.fromEntries(Object.entries(local.flows ?? {}).filter(([k]) => isSample(k))) },
    settings: { ...(s.settings as Settings), ...(keep as Settings) },
  };
};
