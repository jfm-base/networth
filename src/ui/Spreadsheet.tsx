import { useRef, useState } from 'react';
import { today } from '../core/dates';
import { exportRows, planImport, templateRows, toCSV, type ImportPlan } from '../core/sheet';
import { getFx } from '../state/fx';
import { selectData, useData, useStore } from '../state/store';
import { Sheet, shareOrDownload, toast } from './common';

const csvType = 'text/csv';

export function SpreadsheetCard() {
  const data = useData();
  const fileRef = useRef<HTMLInputElement>(null);
  const [plan, setPlan] = useState<{ plan: ImportPlan; file: string } | null>(null);

  const exp = (mode: 'current' | 'history') =>
    shareOrDownload(`networth-${mode === 'current' ? 'holdings' : 'history'}-${today()}.csv`, toCSV(exportRows(data, mode, getFx())), csvType);

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const text = await f.text();
      setPlan({ plan: planImport(selectData(useStore.getState()), text, getFx()), file: f.name });
    } catch {
      toast('Could not read that file');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const apply = () => {
    if (!plan) return;
    const st = useStore.getState();
    st.replaceData({ ...plan.plan.data, settings: { ...st.settings, lastUpdateAt: new Date().toISOString() } });
    toast(`Imported ${plan.plan.entries} entries${plan.plan.contributions ? ` and ${plan.plan.contributions} contributions` : ''}`);
    setPlan(null);
  };

  return (
    <div className="card card-pad">
      <p className="hint" style={{ margin: '0 4px 12px' }}>
        One row per holding (or balance) per date. Opens in Numbers, Excel and Google Sheets, and the same layout imports back in.
      </p>
      <div className="btn-row" style={{ marginBottom: 10 }}>
        <button className="btn" onClick={() => exp('current')} disabled={!data.accounts.length}>Current holdings</button>
        <button className="btn" onClick={() => exp('history')} disabled={!data.accounts.length}>Full history</button>
      </div>
      <div className="btn-row">
        <button className="btn" onClick={() => shareOrDownload('networth-template.csv', toCSV(templateRows()), csvType)}>Template</button>
        <button className="btn primary" onClick={() => fileRef.current?.click()}>Import…</button>
      </div>
      <input ref={fileRef} type="file" accept=".csv,.tsv,.txt,text/csv,text/plain,text/tab-separated-values" hidden onChange={(e) => onFile(e.target.files?.[0])} />
      <p className="hint" style={{ margin: '10px 4px 0' }}>
        Importing adds to what's here: rows go to the account with the same name and institution (new ones are created), each date becomes a history entry, and the newest date sets an investment account's current holdings. Save as CSV from your spreadsheet app.
      </p>
      {plan && <ImportPreview plan={plan.plan} file={plan.file} onClose={() => setPlan(null)} onApply={apply} />}
    </div>
  );
}

function ImportPreview({ plan, file, onClose, onApply }: { plan: ImportPlan; file: string; onClose: () => void; onApply: () => void }) {
  const ok = !plan.errors.length && plan.entries + plan.contributions > 0;
  const list = (title: string, items: string[]) => items.length > 0 && (
    <p className="import-line"><b>{title}:</b> {items.join(', ')}</p>
  );
  return (
    <Sheet title="Import spreadsheet" onClose={onClose}>
      <p className="muted" style={{ margin: '0 0 12px', wordBreak: 'break-all' }}>{file}</p>
      {plan.errors.length > 0 ? (
        <div className="banner banner-error">
          <b>{plan.errors.length === 1 ? 'Fix this in the file' : `Fix these ${plan.errors.length} problems in the file`}, then import again. Nothing was changed.</b>
          <ul className="import-list">{plan.errors.slice(0, 12).map((e, i) => <li key={i}>{e}</li>)}</ul>
          {plan.errors.length > 12 && <div>…and {plan.errors.length - 12} more.</div>}
        </div>
      ) : (
        <>
          {(plan.entries > 0 || !plan.contributions) && <p className="import-line"><b>{plan.entries}</b> history {plan.entries === 1 ? 'entry' : 'entries'} will be added or updated.</p>}
          {plan.contributions > 0 && <p className="import-line"><b>{plan.contributions}</b> {plan.contributions === 1 ? 'contribution' : 'contributions'} will be recorded (replacing any already recorded for the same account and day).</p>}
          {list('New accounts', plan.createdAccounts)}
          {list('Updated accounts', plan.updatedAccounts)}
          {list('Current holdings replaced', plan.replacedHoldings)}
          {plan.warnings.length > 0 && (
            <div className="banner">
              <ul className="import-list">{plan.warnings.slice(0, 8).map((w, i) => <li key={i}>{w}</li>)}</ul>
              {plan.warnings.length > 8 && <div>…and {plan.warnings.length - 8} more.</div>}
            </div>
          )}
        </>
      )}
      <div className="btn-row" style={{ marginTop: 16 }}>
        <button className="btn" onClick={onClose}>Cancel</button>
        {ok && <button className="btn primary" onClick={onApply}>Import</button>}
      </div>
    </Sheet>
  );
}
