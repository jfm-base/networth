import { useState } from 'react';
import { allocationOf, allocationTotal, round2, singleClass } from '../core/calc';
import { today } from '../core/dates';
import { CURRENCIES, currencySymbol, getBase, inputNum, money, parseNum } from '../core/format';
import { accountCcy } from '../core/calc';
import { fetchQuote, isMoneyMarket, KNOWN_TICKERS, lookupName } from '../core/prices';
import { CATEGORY_LABEL, SUBTYPES, isLiability, type Account, type Allocation, type Category, type Holding, type ISODate } from '../core/types';
import { useStore } from '../state/store';
import { AllocationEditor, Seg, Sheet, toast, toastUndo } from './common';

const CAT_OPTIONS: { value: Category; label: string }[] = [
  { value: 'cash', label: 'Cash' },
  { value: 'investment', label: 'Investment' },
  { value: 'property', label: 'Property' },
  { value: 'credit', label: 'Credit Card' },
  { value: 'loan', label: 'Loan' },
];

/** Amount field showing the currency's symbol. Accepts "1,234.56" and "1.234,56". */
export const MoneyInput = ({ value, onChange, autoFocus, placeholder = '0', ccy }: { value: string; onChange: (s: string) => void; autoFocus?: boolean; placeholder?: string; ccy?: string }) => {
  const sym = currencySymbol(ccy);
  return (
    <div className="input-money">
      <span className="sym">{sym}</span>
      <input className="input num" inputMode="decimal" value={value} placeholder={placeholder} autoFocus={autoFocus}
        style={{ paddingLeft: 22 + sym.length * 9 }} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
};

export function CurrencySelect({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  const known = CURRENCIES.some((c) => c.code === value);
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
      {!known && <option value={value}>{value}</option>}
      {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
    </select>
  );
}

/* ---------------- Account ---------------- */

export function AccountForm({ account, defaultCategory, onClose, onCreated }: {
  account?: Account; defaultCategory?: Category; onClose: () => void; onCreated?: (id: string) => void;
}) {
  const { addAccount, updateAccount, deleteAccount } = useStore.getState();
  const editing = !!account;
  const [category, setCategory] = useState<Category>(account?.category ?? defaultCategory ?? 'cash');
  const [subtype, setSubtype] = useState(account?.subtype ?? SUBTYPES[defaultCategory ?? 'cash'][0]);
  const [name, setName] = useState(account?.name ?? '');
  const [institution, setInstitution] = useState(account?.institution ?? '');
  const [tracking, setTracking] = useState<Account['tracking']>(account?.tracking ?? 'holdings');
  const [currency, setCurrency] = useState(account ? accountCcy(account) : getBase());
  const [balance, setBalance] = useState(account?.balance ? inputNum(account.balance) : '');
  const [limit, setLimit] = useState(account?.creditLimit ? inputNum(account.creditLimit) : '');
  const [alloc, setAlloc] = useState<Allocation>(allocationOf(account?.allocation ?? { equity: 100 }));
  const [note, setNote] = useState(account?.note ?? '');
  const [closed, setClosed] = useState(!!account?.closed);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const isInv = category === 'investment';
  const effTracking = isInv ? tracking : 'balance';
  const bal = parseNum(balance);
  const needsBalance = effTracking === 'balance' && !editing;
  const allocOk = !(isInv && effTracking === 'balance') || Math.abs(allocationTotal(alloc) - 100) < 0.01;
  const valid = name.trim() && (!needsBalance || !isNaN(bal) || balance === '') && allocOk;

  const changeCategory = (c: Category) => { setCategory(c); setSubtype(SUBTYPES[c][0]); };

  const save = () => {
    if (!valid) return;
    const base = {
      name: name.trim(), institution: institution.trim(), category, subtype, currency,
      tracking: effTracking as Account['tracking'],
      allocation: isInv && effTracking === 'balance' ? alloc : undefined,
      creditLimit: category === 'credit' && !isNaN(parseNum(limit)) ? parseNum(limit) : undefined,
      note: note.trim() || undefined,
    };
    if (editing) {
      updateAccount(account.id, { ...base, closed });
      toast('Account updated');
    } else {
      const id = addAccount({ ...base, balance: isNaN(bal) ? 0 : round2(Math.abs(bal)) });
      toast('Account added');
      onCreated?.(id);
    }
    onClose();
  };

  return (
    <Sheet title={editing ? 'Edit account' : 'Add account'} onClose={onClose}>
      <div className="field"><span className="lbl">Type</span>
        <Seg value={category} onChange={changeCategory} options={CAT_OPTIONS} wrap />
      </div>
      <label className="field"><span className="lbl">Account name</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={isInv ? 'e.g. Roth IRA' : category === 'credit' ? 'e.g. Sapphire Preferred' : 'e.g. Total Checking'} />
      </label>
      <label className="field"><span className="lbl">Institution</span>
        <input className="input" value={institution} onChange={(e) => setInstitution(e.target.value)} placeholder="e.g. Chase, Schwab" />
      </label>
      <label className="field"><span className="lbl">Kind</span>
        <select className="input" value={subtype} onChange={(e) => setSubtype(e.target.value)}>
          {SUBTYPES[category].map((s) => <option key={s}>{s}</option>)}
        </select>
      </label>
      <label className="field"><span className="lbl">Currency</span>
        <CurrencySelect value={currency} onChange={setCurrency} />
      </label>
      {editing && currency !== accountCcy(account) && (
        <p className="hint">Existing balances and history keep their numbers and are read as {currency} from now on. Use this to fix a wrong currency, not to convert.</p>
      )}
      {isInv && (
        <div className="field"><span className="lbl">Track by</span>
          <Seg value={tracking} onChange={setTracking} options={[{ value: 'holdings', label: 'Individual holdings' }, { value: 'balance', label: 'Total balance only' }]} />
          <p className="hint" style={{ marginTop: 8 }}>
            {tracking === 'holdings' ? 'Add each fund or stock with its share count. Value updates when prices refresh.' : 'Enter the account total yourself, and set its overall asset mix below.'}
          </p>
        </div>
      )}
      {needsBalance && (
        <label className="field"><span className="lbl">{isLiability(category) ? 'Amount owed' : 'Current balance'}</span>
          <MoneyInput value={balance} onChange={setBalance} ccy={currency} />
        </label>
      )}
      {category === 'credit' && (
        <label className="field"><span className="lbl">Credit limit (optional)</span>
          <MoneyInput value={limit} onChange={setLimit} placeholder="optional" ccy={currency} />
        </label>
      )}
      {isInv && effTracking === 'balance' && <AllocationEditor value={alloc} onChange={setAlloc} />}
      <label className="field"><span className="lbl">Note (optional)</span>
        <textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Account number hint, login, anything" />
      </label>
      {editing && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="toggle-row" style={{ borderTop: 0 }}>
            <div><div>Closed account</div><div className="muted" style={{ fontSize: 13, marginTop: 2 }}>Hidden from totals; history kept</div></div>
            <button type="button" role="switch" aria-checked={closed} className={`toggle ${closed ? 'on' : ''}`} onClick={() => setClosed(!closed)} />
          </div>
        </div>
      )}
      <button className="btn primary block" disabled={!valid} onClick={save}>{editing ? 'Save' : 'Add account'}</button>
      {editing && (
        <button className="btn danger block" style={{ marginTop: 10 }}
          onClick={() => { if (confirmDelete) { const undo = deleteAccount(account.id); toastUndo(`${account.name} deleted`, () => { undo(); location.hash = `#/account/${account.id}`; }); onClose(); location.hash = '#/'; } else setConfirmDelete(true); }}>
          {confirmDelete ? 'Tap again to delete account and all its history' : 'Delete account'}
        </button>
      )}
    </Sheet>
  );
}

/* ---------------- Balance entry ---------------- */

export function BalanceForm({ account, entry, onClose }: {
  account: Account; entry?: { date: ISODate; value: number }; onClose: () => void;
}) {
  const { setBalance, setHistoricalValue, deleteSnapshot } = useStore.getState();
  const holdingsMode = account.tracking === 'holdings';
  const ccy = accountCcy(account);
  const [value, setValue] = useState(entry ? inputNum(entry.value) : '');
  const [date, setDate] = useState<ISODate>(entry?.date ?? (holdingsMode ? '' : today()));
  const v = parseNum(value);
  const t = today();
  const valid = !isNaN(v) && v >= 0 && !!date && date <= t && !(holdingsMode && date === t);
  const liability = isLiability(account.category);

  const save = () => {
    if (!valid) return;
    if (entry && entry.date !== date) deleteSnapshot(account.id, entry.date);
    if (holdingsMode) setHistoricalValue(account.id, v, date);
    else setBalance(account.id, v, date);
    toast(date === t ? 'Balance updated' : 'History saved');
    onClose();
  };

  return (
    <Sheet title={entry ? 'Edit entry' : holdingsMode ? 'Add past value' : 'Update balance'} onClose={onClose}>
      {!entry && !holdingsMode && <p className="hint" style={{ margin: '0 4px 14px' }}>Current: {money(account.balance, ccy)}. Pick an earlier date to fill in history.</p>}
      {holdingsMode && <p className="hint" style={{ margin: '0 4px 14px' }}>Backfill the account's total on a past date, e.g. from an old statement. Today's value always comes from the holdings.</p>}
      <label className="field"><span className="lbl">{liability ? 'Amount owed' : 'Balance'}</span>
        <MoneyInput value={value} onChange={setValue} autoFocus ccy={ccy} />
      </label>
      <label className="field"><span className="lbl">Date</span>
        <input className="input" type="date" value={date} max={holdingsMode ? undefined : t} onChange={(e) => setDate(e.target.value)} />
      </label>
      {holdingsMode && date === t && <p className="hint err">Choose a date before today.</p>}
      <button className="btn primary block" disabled={!valid} onClick={save}>Save</button>
      {entry && (
        <button className="btn danger block" style={{ marginTop: 10 }} onClick={() => { toastUndo('Entry deleted', deleteSnapshot(account.id, entry.date)); onClose(); }}>Delete entry</button>
      )}
    </Sheet>
  );
}

/* ---------------- Holding ---------------- */

type HoldingKind = 'ticker' | 'other' | 'cash';

export function HoldingForm({ accountId, holding, onClose }: { accountId: string; holding?: Holding; onClose: () => void }) {
  const { upsertHolding, deleteHolding } = useStore.getState();
  const apiKey = useStore((s) => s.settings.finnhubKey);
  const account = useStore((s) => s.accounts.find((a) => a.id === accountId));
  const acctCcy = account ? accountCcy(account) : getBase();
  const initialKind: HoldingKind = !holding ? 'ticker'
    : holding.symbol ? 'ticker' : holding.name === 'Cash' && holding.price === 1 ? 'cash' : 'other';
  const [kind, setKind] = useState<HoldingKind>(initialKind);
  const [symbol, setSymbol] = useState(holding?.symbol ?? '');
  const [name, setName] = useState(holding?.name ?? '');
  const [sharesS, setSharesS] = useState(holding ? inputNum(holding.shares) : '');
  const [priceS, setPriceS] = useState(holding ? inputNum(holding.price) : '');
  const [ccy, setCcy] = useState(holding?.currency ?? acctCcy);
  const [priceSource, setPriceSource] = useState<Holding['priceSource']>(holding?.priceSource ?? (apiKey ? 'auto' : 'manual'));
  const [costS, setCostS] = useState(holding?.costBasis ? inputNum(holding.costBasis) : '');
  const [alloc, setAlloc] = useState<Allocation>(holding?.allocation ?? singleClass('equity'));
  const [lookup, setLookup] = useState<'idle' | 'busy' | 'ok' | 'none'>('idle');
  const [lookupMsg, setLookupMsg] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const shares = parseNum(sharesS), price = parseNum(priceS), cost = parseNum(costS);

  const doLookup = async () => {
    const sym = symbol.trim().toUpperCase();
    if (!sym) return;
    setSymbol(sym);
    const known = KNOWN_TICKERS[sym];
    if (known) {
      setCcy('USD'); // the built-in list is US listings
      if (!name || !holding) setName(known.name);
      if (!holding) setAlloc(allocationOf(known.allocation));
    }
    if (isMoneyMarket(sym)) { setPriceS('1'); setPriceSource('manual'); setLookup('ok'); setLookupMsg('Money market fund: priced at $1.00'); return; }
    if (!apiKey) { setLookup('none'); setLookupMsg('Add a Finnhub key in Settings to fetch prices automatically. Enter the price manually for now.'); setPriceSource('manual'); return; }
    setLookup('busy');
    const [q, n] = await Promise.all([fetchQuote(sym, apiKey), known ? Promise.resolve(null) : lookupName(sym, apiKey)]);
    if (n && !name) setName(n);
    if (q.price) {
      setPriceS(inputNum(q.price)); setPriceSource('auto'); setCcy('USD'); setLookup('ok');
      setLookupMsg(`Latest price ${money(q.price, 'USD')} (US listing, priced in USD${acctCcy !== 'USD' ? `; converted to ${acctCcy} for the account` : ''})`);
    } else {
      setPriceSource('manual'); setLookup('none');
      setLookupMsg(`${q.error ?? 'No quote'}. Many mutual funds and 401(k) funds aren't covered, so enter the price manually.`);
    }
  };

  const allocOk = Math.abs(allocationTotal(alloc) - 100) < 0.01;
  const valid = kind === 'cash'
    ? !isNaN(shares) && shares >= 0
    : (kind === 'other' ? name.trim() : symbol.trim()) && !isNaN(shares) && shares >= 0 && !isNaN(price) && price >= 0 && allocOk;

  const save = () => {
    if (!valid) return;
    const now = new Date().toISOString();
    const h: Omit<Holding, 'id'> & { id?: string } = kind === 'cash'
      ? { id: holding?.id, accountId, name: 'Cash', shares: round2(shares), price: 1, currency: undefined, priceSource: 'manual', priceUpdatedAt: now, allocation: singleClass('cash') }
      : {
          id: holding?.id, accountId,
          symbol: kind === 'ticker' ? symbol.trim().toUpperCase() : undefined,
          name: name.trim() || symbol.trim().toUpperCase(),
          shares, price, currency: ccy !== acctCcy ? ccy : undefined, priceSource: kind === 'ticker' ? priceSource : 'manual',
          priceUpdatedAt: holding && holding.price === price ? holding.priceUpdatedAt : now,
          costBasis: !isNaN(cost) && cost > 0 ? cost : undefined,
          allocation: alloc,
        };
    upsertHolding(h);
    toast(holding ? 'Holding updated' : 'Holding added');
    onClose();
  };

  return (
    <Sheet title={holding ? 'Edit holding' : 'Add holding'} onClose={onClose}>
      <div className="field">
        <Seg value={kind} onChange={setKind} options={[{ value: 'ticker', label: 'Ticker' }, { value: 'other', label: 'No ticker' }, { value: 'cash', label: 'Cash' }]} />
      </div>
      {kind === 'cash' ? (
        <label className="field"><span className="lbl">Cash amount</span><MoneyInput value={sharesS} onChange={setSharesS} autoFocus ccy={acctCcy} /></label>
      ) : (
        <>
          {kind === 'ticker' && (
            <label className="field"><span className="lbl">Ticker</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <input className="input" style={{ textTransform: 'uppercase' }} value={symbol} autoCapitalize="characters" autoCorrect="off" placeholder="e.g. VTI"
                  onChange={(e) => { setSymbol(e.target.value); setLookup('idle'); }} onBlur={() => symbol && lookup === 'idle' && doLookup()} />
                <button type="button" className="btn" style={{ flexShrink: 0, whiteSpace: 'nowrap' }} onClick={doLookup} disabled={!symbol || lookup === 'busy'}>{lookup === 'busy' ? '…' : 'Look up'}</button>
              </div>
            </label>
          )}
          {lookupMsg && kind === 'ticker' && <p className={`hint ${lookup === 'none' ? 'err' : ''}`}>{lookupMsg}</p>}
          <label className="field"><span className="lbl">Name</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === 'other' ? 'e.g. Target Date 2055 Trust' : 'Fund or company name'} />
          </label>
          <div className="btn-row">
            <label className="field"><span className="lbl">Shares</span>
              <input className="input num" inputMode="decimal" value={sharesS} onChange={(e) => setSharesS(e.target.value)} placeholder="0" />
            </label>
            <label className="field"><span className="lbl">Price per share</span>
              <MoneyInput value={priceS} ccy={ccy} onChange={(s) => { setPriceS(s); if (kind === 'ticker' && lookup !== 'ok') setPriceSource('manual'); }} />
            </label>
          </div>
          <label className="field"><span className="lbl">Price currency</span>
            <CurrencySelect value={ccy} onChange={setCcy} />
          </label>
          {ccy !== acctCcy && <p className="hint">Priced in {ccy}; counted in {acctCcy} for this account at the daily exchange rate.</p>}
          {kind === 'ticker' && (
            <div className="field"><span className="lbl">Price updates</span>
              <Seg value={priceSource} onChange={setPriceSource} options={[{ value: 'auto', label: 'Automatic' }, { value: 'manual', label: 'Manual' }]} />
              {priceSource === 'auto' && !apiKey && <p className="hint" style={{ marginTop: 8 }}>Needs a Finnhub API key (Settings). Until then the price stays as entered.</p>}
            </div>
          )}
          {!isNaN(shares) && !isNaN(price) && <p className="hint">Value: <b>{money(round2(shares * price), ccy)}</b></p>}
          <label className="field"><span className="lbl">Total cost basis (optional)</span>
            <MoneyInput value={costS} onChange={setCostS} placeholder="for gain/loss" ccy={ccy} />
          </label>
          <AllocationEditor value={alloc} onChange={setAlloc} />
        </>
      )}
      <button className="btn primary block" disabled={!valid} onClick={save}>{holding ? 'Save' : 'Add holding'}</button>
      {holding && (
        <button className="btn danger block" style={{ marginTop: 10 }} onClick={() => { if (confirmDelete) { toastUndo(`${holding.symbol || holding.name} removed`, deleteHolding(holding.id)); onClose(); } else setConfirmDelete(true); }}>
          {confirmDelete ? 'Tap again to remove' : 'Remove holding'}
        </button>
      )}
    </Sheet>
  );
}

export const categoryLabel = (c: Category) => CATEGORY_LABEL[c];
