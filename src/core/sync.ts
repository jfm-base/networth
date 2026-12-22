import { contentHash } from './github';
import { DEVICE_SETTINGS } from './io';
import { SAMPLE_PREFIX } from './sample';
import type { Account, AppData, Flow, Holding, Settings, Snapshot } from './types';

/**
 * Sync between devices through one file in the backup repository. Each device
 * keeps a copy of what it last synced (the "base") and merges three ways:
 * whatever only one side changed since the base wins; when both changed the
 * same record, this device's version wins; a deletion loses to an edit.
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

/* ---------------- Three-way merge ---------------- */

const same = (a: unknown, b: unknown) => (a === undefined || b === undefined ? a === b : stableStringify(a) === stableStringify(b));

/** Merge one value: one side's change wins; both changed → local, except an edit beats a deletion. */
const pick = <T>(b: T | undefined, l: T | undefined, r: T | undefined): T | undefined => {
  if (same(l, r)) return l;
  if (same(l, b)) return r;
  if (same(r, b)) return l;
  if (l === undefined) return r;
  return l;
};

const mergeMaps = <T>(b: Map<string, T>, l: Map<string, T>, r: Map<string, T>, order: string[]): Map<string, T> => {
  const out = new Map<string, T>();
  const keys = [...new Set([...order, ...l.keys(), ...r.keys(), ...b.keys()])];
  for (const k of keys) {
    const v = pick(b.get(k), l.get(k), r.get(k));
    if (v !== undefined) out.set(k, v);
  }
  return out;
};

const byId = <T extends { id: string }>(list: T[]) => new Map(list.map((x) => [x.id, x]));
const snapMap = (s: Record<string, Snapshot[]>) => new Map(Object.values(s).flat().map((x) => [`${x.accountId}|${x.date}`, x]));
const flowMap = (f: Record<string, Flow[]>) => new Map(Object.values(f).flat().map((x) => [x.id, x]));
const group = <T extends { accountId: string; date: string }>(items: T[]): Record<string, T[]> => {
  const out: Record<string, T[]> = {};
  for (const x of items) (out[x.accountId] ??= []).push(x);
  for (const k of Object.keys(out)) out[k].sort((a, b) => a.date.localeCompare(b.date));
  return out;
};

export interface MergeResult { data: SharedData; conflicts: number }

export function merge3(base: SharedData | null, local: SharedData, remote: SharedData): MergeResult {
  const b = base ?? { accounts: [], holdings: [], snapshots: {}, flows: {}, settings: {} };
  let conflicts = 0;
  const count = <T>(bm: Map<string, T>, lm: Map<string, T>, rm: Map<string, T>) => {
    for (const k of new Set([...lm.keys(), ...rm.keys()])) {
      const bv = bm.get(k), lv = lm.get(k), rv = rm.get(k);
      if (!same(lv, rv) && !same(lv, bv) && !same(rv, bv)) conflicts++;
    }
  };

  const [bA, lA, rA] = [byId(b.accounts), byId(local.accounts), byId(remote.accounts)];
  count(bA, lA, rA);
  const accounts = [...mergeMaps(bA, lA, rA, local.accounts.map((a) => a.id)).values()];
  const alive = new Set(accounts.map((a) => a.id));

  const [bH, lH, rH] = [byId(b.holdings), byId(local.holdings), byId(remote.holdings)];
  count(bH, lH, rH);
  const holdings = [...mergeMaps(bH, lH, rH, local.holdings.map((h) => h.id)).values()].filter((h) => alive.has(h.accountId));

  const [bS, lS, rS] = [snapMap(b.snapshots), snapMap(local.snapshots), snapMap(remote.snapshots)];
  const snapshots = group([...mergeMaps(bS, lS, rS, []).values()].filter((s) => alive.has(s.accountId)));

  const [bF, lF, rF] = [flowMap(b.flows), flowMap(local.flows), flowMap(remote.flows)];
  const flows = group([...mergeMaps(bF, lF, rF, []).values()].filter((f) => alive.has(f.accountId)));

  const settings: Record<string, unknown> = {};
  const bs = b.settings as Record<string, unknown>, ls = local.settings as Record<string, unknown>, rs = remote.settings as Record<string, unknown>;
  for (const k of new Set([...Object.keys(ls), ...Object.keys(rs), ...Object.keys(bs)])) {
    const v = pick(bs[k], ls[k], rs[k]);
    if (v !== undefined) settings[k] = v;
  }

  return { data: { accounts, holdings, snapshots, flows, settings }, conflicts };
}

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
