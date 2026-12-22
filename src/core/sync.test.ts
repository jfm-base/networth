import { describe, expect, it } from 'vitest';
import { sampleData } from './sample';
import { applyShared, merge3, noteChanges, sharedHash, sharedOf, stableStringify, type SharedData } from './sync';
import type { Account, AppData } from './types';

const acct = (id: string, p: Partial<Account> = {}): Account => ({
  id, name: id, institution: '', category: 'cash', subtype: 'Checking', currency: 'USD', tracking: 'balance', balance: 0, createdAt: '', ...p,
});
const shared = (p: Partial<SharedData> = {}): SharedData => ({
  accounts: [acct('a', { balance: 100 }), acct('b', { balance: 200 })],
  holdings: [],
  snapshots: {
    a: [{ accountId: 'a', date: '2026-12-01', value: 100 }],
    b: [{ accountId: 'b', date: '2026-12-01', value: 200 }],
  },
  flows: {},
  settings: { baseCurrency: 'EUR' },
  ...p,
});
const clone = <T>(x: T): T => structuredClone(x);

describe('sync merge', () => {
  it('takes whichever side changed', () => {
    const base = shared();
    const local = clone(base); local.accounts[0].balance = 150;
    const remote = clone(base); remote.accounts[1].balance = 250; remote.settings.baseCurrency = 'USD';
    const { data, conflicts } = merge3(base, local, remote);
    expect(data.accounts.map((a) => a.balance)).toEqual([150, 250]);
    expect(data.settings.baseCurrency).toBe('USD');
    expect(conflicts).toBe(0);
  });

  it('adds new records from both sides and keeps entries on new dates', () => {
    const base = shared();
    const local = clone(base);
    local.accounts.push(acct('c'));
    local.snapshots.a.push({ accountId: 'a', date: '2026-12-10', value: 110 });
    const remote = clone(base);
    remote.accounts.push(acct('d'));
    remote.snapshots.a.push({ accountId: 'a', date: '2026-12-05', value: 105 });
    remote.flows = { a: [{ id: 'f', accountId: 'a', date: '2026-12-05', amount: 5, source: 'manual' }] };
    const { data } = merge3(base, local, remote);
    expect(data.accounts.map((a) => a.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(data.snapshots.a.map((s) => s.date)).toEqual(['2026-12-01', '2026-12-05', '2026-12-10']);
    expect(data.flows.a).toHaveLength(1);
  });

  it('deletes what one side deleted, with its holdings, history and contributions', () => {
    const base = shared({ holdings: [{ id: 'h', accountId: 'b', name: 'X', shares: 1, price: 1, priceSource: 'manual', allocation: { equity: 100, fixedIncome: 0, cash: 0, alternatives: 0 } }] });
    const local = clone(base);
    const remote = clone(base);
    remote.accounts = remote.accounts.filter((a) => a.id !== 'b');
    remote.holdings = [];
    delete remote.snapshots.b;
    const { data } = merge3(base, local, remote);
    expect(data.accounts.map((a) => a.id)).toEqual(['a']);
    expect(data.holdings).toEqual([]);
    expect(data.snapshots.b).toBeUndefined();
  });

  it('on a real conflict this device wins, and an edit beats a deletion', () => {
    const base = shared();
    const local = clone(base); local.accounts[0].balance = 1; local.accounts = local.accounts.filter((a) => a.id !== 'b');
    const remote = clone(base); remote.accounts[0].balance = 2; remote.accounts[1].balance = 999;
    const { data, conflicts } = merge3(base, local, remote);
    expect(data.accounts.find((a) => a.id === 'a')!.balance).toBe(1);
    expect(data.accounts.find((a) => a.id === 'b')!.balance).toBe(999);
    expect(conflicts).toBeGreaterThan(0);
  });

  it('without a base, combines both sides', () => {
    const local = shared();
    const remote = shared({ accounts: [acct('a', { balance: 100 }), acct('z')] });
    const { data } = merge3(null, local, remote);
    expect(data.accounts.map((a) => a.id).sort()).toEqual(['a', 'b', 'z']);
  });

  it('leaves sample data and device settings out, and keeps them when applying', () => {
    const d: AppData = sampleData();
    d.accounts.push(acct('real'));
    d.settings = { ...d.settings, finnhubKey: 'k', theme: 'dark', hideAmounts: true, baseCurrency: 'EUR' };
    const s = sharedOf(d);
    expect(s.accounts.map((a) => a.id)).toEqual(['real']);
    expect(stableStringify(s)).not.toContain('finnhubKey');
    expect((s.settings as Record<string, unknown>).theme).toBeUndefined();
    const incoming = { ...s, accounts: [acct('other')], settings: { baseCurrency: 'USD' } };
    const after = applyShared(d, incoming);
    expect(after.accounts.some((a) => a.id === 'other')).toBe(true);
    expect(after.accounts.some((a) => a.id.startsWith('sample-'))).toBe(true);
    expect(after.accounts.some((a) => a.id === 'real')).toBe(false);
    expect(after.settings).toMatchObject({ finnhubKey: 'k', theme: 'dark', hideAmounts: true, baseCurrency: 'USD' });
  });

  it('hashes equal data equally regardless of key order', () => {
    const a = shared();
    const b = { ...a, settings: { ...a.settings }, flows: {}, holdings: [], snapshots: a.snapshots, accounts: a.accounts.map((x) => ({ ...x })) };
    expect(sharedHash(a)).toBe(sharedHash(JSON.parse(JSON.stringify(b))));
  });

  it('merges different fields of the same record', () => {
    const base = shared();
    const local = clone(base); local.accounts[0].balance = 111;
    const remote = clone(base); remote.accounts[0].name = 'Renamed';
    const { data, conflicts } = merge3(base, local, remote);
    expect(data.accounts[0]).toMatchObject({ balance: 111, name: 'Renamed' });
    expect(conflicts).toBe(1);
  });

  it('when both changed the same field, the more recent edit wins', () => {
    const base = shared();
    const local = clone(base); local.accounts[0].balance = 1;   // edited offline on a flight, earlier
    const remote = clone(base); remote.accounts[0].balance = 2; // edited later on the computer
    const older = { 'a:a': '2026-12-20T10:00:00Z' }, later = { 'a:a': '2026-12-21T10:00:00Z' };
    expect(merge3(base, local, remote, older, later).data.accounts[0].balance).toBe(2);
    expect(merge3(base, local, remote, later, older).data.accounts[0].balance).toBe(1);
    const m = merge3(base, local, remote, older, later);
    expect(m.stamps['a:a']).toBe(later['a:a']);
  });

  it('stamps only records that changed', () => {
    const s0 = shared();
    const log0 = noteChanges(null, s0, 'T0');
    expect(log0.stamps).toEqual({});
    const s1 = clone(s0); s1.accounts[1].balance = 5;
    const log1 = noteChanges(log0, s1, 'T1');
    expect(log1.stamps).toEqual({ 'a:b': 'T1' });
    expect(noteChanges(log1, s1, 'T2').stamps).toEqual({ 'a:b': 'T1' });
  });
});
