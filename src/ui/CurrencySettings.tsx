import { currenciesInUse, earliestDate } from '../core/calc';
import { timeAgo, today } from '../core/dates';
import { LOCALES, getLocale } from '../core/format';
import { missingCurrencies } from '../core/fx';
import { useFxStore } from '../state/fx';
import { useData, useStore } from '../state/store';
import { toast } from './common';
import { CurrencySelect } from './forms';

export function CurrencySettings() {
  const data = useData();
  const setSettings = useStore((s) => s.setSettings);
  const base = data.settings.baseCurrency || 'USD';
  const { table, fetchedAt, error, loading, ensure } = useFxStore();
  const used = currenciesInUse(data, base);
  const foreign = used.filter((c) => c !== base);
  const missing = missingCurrencies(table, used);
  const sample = (loc: string) => new Intl.NumberFormat(loc || undefined, { style: 'currency', currency: base }).format(1234.56);

  const refresh = async () => {
    await ensure(used, earliestDate(data, data.accounts) ?? today(), true);
    const err = useFxStore.getState().error;
    toast(err ? err : 'Exchange rates updated');
  };

  return (
    <div className="card card-pad">
      <label className="field"><span className="lbl">Reporting currency</span>
        <CurrencySelect value={base} onChange={(c) => { setSettings({ baseCurrency: c }); toast(`Totals now shown in ${c}`); }} />
      </label>
      <p className="hint">Net worth, charts and allocation are shown in this currency. Each account keeps its own currency, and history is converted at each day's exchange rate.</p>
      <label className="field"><span className="lbl">Number &amp; date format</span>
        <select className="input" value={data.settings.locale ?? ''} onChange={(e) => setSettings({ locale: e.target.value || undefined })}>
          {LOCALES.map((l) => <option key={l.value} value={l.value}>{l.label} · {sample(l.value)}</option>)}
        </select>
      </label>
      {foreign.length > 0 && (
        <>
          {missing.length > 0
            ? <div className="banner err">{loading ? 'Loading exchange rates…' : `No exchange rates yet for ${missing.join(', ')}${error ? ` (${error})` : ''}. Totals count them 1:1 until rates load.`}</div>
            : <p className="hint">
                Rates for {foreign.join(', ')} from the European Central Bank, updated {timeAgo(fetchedAt)}.
                {foreign.slice(0, 3).map((c) => <span key={c}><br />1 {c} = {new Intl.NumberFormat(getLocale(), { style: 'currency', currency: base, minimumFractionDigits: 4, maximumFractionDigits: 4 }).format(convertLatest(table, c, base))}</span>)}
              </p>}
          <button className="btn block" onClick={refresh} disabled={loading}>{loading ? 'Updating…' : 'Update exchange rates'}</button>
        </>
      )}
    </div>
  );
}

const convertLatest = (table: ReturnType<typeof useFxStore.getState>['table'], from: string, to: string) => {
  const per = (c: string) => (c === 'EUR' ? 1 : table[c]?.values.at(-1) ?? NaN);
  return per(to) / per(from);
};
