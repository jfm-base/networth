import { useMemo } from 'react';
import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import { del, get, set } from 'idb-keyval';
import { addDays, today } from '../core/dates';
import { fetchRates, makeFx, mergeRates, type Fx, type RateTable } from '../core/fx';
import type { ISODate } from '../core/types';
import { useStore } from './store';

const idbStorage: StateStorage = {
  getItem: async (k) => (await get<string>(k)) ?? null,
  setItem: (k, v) => set(k, v),
  removeItem: (k) => del(k),
};

const STALE_MS = 6 * 60 * 60 * 1000;

interface FxStore {
  table: RateTable;
  /** Earliest date the table was fetched from, and which currencies it covers. */
  coveredFrom?: ISODate;
  symbols: string[];
  fetchedAt?: string;
  error?: string;
  loading: boolean;
  /** Make sure rates exist for `needed` currencies from `from` to today. Cheap when already up to date. */
  ensure(needed: string[], from: ISODate, force?: boolean): Promise<void>;
}

/**
 * Exchange-rate cache. Kept apart from the user's data: it is never backed up,
 * since it can always be downloaded again.
 */
export const useFxStore = create<FxStore>()(
  persist(
    (setState, getState) => ({
      table: {},
      symbols: [],
      loading: false,
      async ensure(needed, from, force = false) {
        const list = [...new Set(needed.filter((c) => c !== 'EUR'))].sort();
        if (!list.length || getState().loading) return;
        const s = getState();
        // Start a week early so the first day always has a prior business-day rate.
        const want = addDays(from < today() ? from : today(), -7);
        const missing = list.some((c) => !s.symbols.includes(c));
        const earlier = !s.coveredFrom || want < s.coveredFrom;
        const stale = !s.fetchedAt || Date.now() - new Date(s.fetchedAt).getTime() > STALE_MS;
        if (!missing && !earlier && !stale && !force) return;
        let fetchFrom = want, symbols = list;
        if (!missing && !earlier) {
          // Only top up the recent end.
          const last = list.map((c) => s.table[c]?.dates.at(-1) ?? want).sort()[0];
          fetchFrom = addDays(last, -3);
        } else {
          symbols = [...new Set([...list, ...s.symbols])].sort();
          if (s.coveredFrom && s.coveredFrom < want) fetchFrom = s.coveredFrom;
        }
        setState({ loading: true });
        try {
          const rates = await fetchRates(symbols, fetchFrom);
          setState((cur) => ({
            table: mergeRates(cur.table, rates),
            symbols: [...new Set([...cur.symbols, ...symbols])].sort(),
            coveredFrom: !cur.coveredFrom || fetchFrom < cur.coveredFrom ? fetchFrom : cur.coveredFrom,
            fetchedAt: new Date().toISOString(),
            error: undefined,
          }));
        } catch (e) {
          setState({ error: (e as Error).message });
        } finally {
          setState({ loading: false });
        }
      },
    }),
    {
      name: 'networth-fx',
      storage: createJSONStorage(() => idbStorage),
      partialize: (s) => ({ table: s.table, coveredFrom: s.coveredFrom, symbols: s.symbols, fetchedAt: s.fetchedAt }),
    },
  ),
);

export const baseCurrencyOf = () => useStore.getState().settings.baseCurrency || 'USD';

/** Current converter, for non-React code (store actions). */
export const getFx = (): Fx => makeFx(baseCurrencyOf(), useFxStore.getState().table);

/** Current converter for components; changes when rates or the reporting currency change. */
export const useFx = (): Fx => {
  const base = useStore((s) => s.settings.baseCurrency || 'USD');
  const table = useFxStore((s) => s.table);
  return useMemo(() => makeFx(base, table), [base, table]);
};
