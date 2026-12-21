/**
 * Locale- and currency-aware formatting. The app sets the locale (device default
 * or a chosen one) and the reporting currency once; `money(v)` then formats in
 * the reporting currency and `money(v, 'USD')` in a specific one.
 */

/** Currencies with daily ECB reference rates (what the exchange-rate source covers). */
export const CURRENCIES: { code: string; name: string }[] = [
  { code: 'EUR', name: 'Euro' },
  { code: 'USD', name: 'US Dollar' },
  { code: 'GBP', name: 'British Pound' },
  { code: 'CHF', name: 'Swiss Franc' },
  { code: 'JPY', name: 'Japanese Yen' },
  { code: 'CAD', name: 'Canadian Dollar' },
  { code: 'AUD', name: 'Australian Dollar' },
  { code: 'NZD', name: 'New Zealand Dollar' },
  { code: 'SEK', name: 'Swedish Krona' },
  { code: 'NOK', name: 'Norwegian Krone' },
  { code: 'DKK', name: 'Danish Krone' },
  { code: 'PLN', name: 'Polish Złoty' },
  { code: 'CZK', name: 'Czech Koruna' },
  { code: 'HUF', name: 'Hungarian Forint' },
  { code: 'RON', name: 'Romanian Leu' },
  { code: 'ISK', name: 'Icelandic Króna' },
  { code: 'TRY', name: 'Turkish Lira' },
  { code: 'CNY', name: 'Chinese Yuan' },
  { code: 'HKD', name: 'Hong Kong Dollar' },
  { code: 'SGD', name: 'Singapore Dollar' },
  { code: 'KRW', name: 'South Korean Won' },
  { code: 'INR', name: 'Indian Rupee' },
  { code: 'IDR', name: 'Indonesian Rupiah' },
  { code: 'MYR', name: 'Malaysian Ringgit' },
  { code: 'PHP', name: 'Philippine Peso' },
  { code: 'THB', name: 'Thai Baht' },
  { code: 'ILS', name: 'Israeli Shekel' },
  { code: 'MXN', name: 'Mexican Peso' },
  { code: 'BRL', name: 'Brazilian Real' },
  { code: 'ZAR', name: 'South African Rand' },
];

/** Number/date format choices offered in Settings. undefined = device default. */
export const LOCALES: { value: string; label: string }[] = [
  { value: '', label: 'Device default' },
  { value: 'en-US', label: 'English (US)' },
  { value: 'en-GB', label: 'English (UK)' },
  { value: 'de-DE', label: 'Deutsch' },
  { value: 'de-CH', label: 'Deutsch (Schweiz)' },
  { value: 'fr-FR', label: 'Français' },
  { value: 'nl-NL', label: 'Nederlands' },
];

let locale: string | undefined;
let base = 'USD';
const cache = new Map<string, Intl.NumberFormat>();

export const setFormat = (opts: { locale?: string; base?: string }) => {
  if ('locale' in opts) locale = opts.locale || undefined;
  if (opts.base) base = opts.base;
  cache.clear();
};
export const getLocale = () => locale;
export const getBase = () => base;

const nf = (key: string, make: () => Intl.NumberFormat) => {
  let f = cache.get(key);
  if (!f) { f = make(); cache.set(key, f); }
  return f;
};

const fractionDigits = (ccy: string) => new Intl.NumberFormat('en', { style: 'currency', currency: ccy }).resolvedOptions().maximumFractionDigits ?? 2;

export const money = (n: number, ccy: string = base) =>
  nf(`m-${ccy}`, () => new Intl.NumberFormat(locale, { style: 'currency', currency: ccy, minimumFractionDigits: fractionDigits(ccy), maximumFractionDigits: fractionDigits(ccy) })).format(n);

export const money0 = (n: number, ccy: string = base) =>
  nf(`m0-${ccy}`, () => new Intl.NumberFormat(locale, { style: 'currency', currency: ccy, maximumFractionDigits: 0 })).format(n);

export const compactMoney = (n: number, ccy: string = base) =>
  nf(`c-${ccy}`, () => new Intl.NumberFormat(locale, { style: 'currency', currency: ccy, notation: 'compact', maximumFractionDigits: 1 })).format(n);

export const pct = (n: number | null, digits = 1) =>
  n === null || !isFinite(n) ? '—' : nf(`p${digits}`, () => new Intl.NumberFormat(locale, { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits })).format(n);

export const shares = (n: number) => nf('s', () => new Intl.NumberFormat(locale, { maximumFractionDigits: 4 })).format(n);

/** Plain number for pre-filling an input, in the locale's style without grouping (e.g. "1234,5" in German). */
export const inputNum = (n: number | undefined) =>
  n === undefined || !isFinite(n) ? '' : nf('i', () => new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 8 })).format(n);

/** The currency's symbol in the current locale, e.g. "€", "$", "CHF". */
export const currencySymbol = (ccy: string = base) =>
  new Intl.NumberFormat(locale, { style: 'currency', currency: ccy }).formatToParts(0).find((p) => p.type === 'currency')?.value ?? ccy;

export const decimalSeparator = () =>
  new Intl.NumberFormat(locale).formatToParts(1.5).find((p) => p.type === 'decimal')?.value ?? '.';

/**
 * Parse a typed amount in either style: "1,234.56", "1.234,56", "1234,5", "€ 1 234,56".
 * When only one kind of separator appears, it is the decimal mark if it matches
 * the locale's, or if it isn't followed by exactly three digits.
 */
export const parseNum = (s: string, dec: string = decimalSeparator()): number => {
  let t = s.replace(/[^\d.,'\-]/g, '').replace(/'/g, '');
  if (t === '' || t === '-') return NaN;
  const lastDot = t.lastIndexOf('.'), lastComma = t.lastIndexOf(',');
  let decimal: string | null = null;
  if (lastDot >= 0 && lastComma >= 0) decimal = lastDot > lastComma ? '.' : ',';
  else if (lastDot >= 0 || lastComma >= 0) {
    const sep = lastDot >= 0 ? '.' : ',';
    const count = t.split(sep).length - 1;
    const after = t.length - t.lastIndexOf(sep) - 1;
    decimal = count === 1 && (sep === dec || after !== 3) ? sep : null;
  }
  const group = decimal === '.' ? ',' : decimal === ',' ? '.' : null;
  if (group) t = t.split(group).join('');
  if (!decimal) t = t.replace(/[.,]/g, '');
  else t = t.replace(decimal, '.');
  if (t === '.' || t === '-.') return NaN;
  const n = Number(t);
  return isFinite(n) ? n : NaN;
};

/** Best guess at a person's home currency from their device region. */
export const guessCurrency = (): string => {
  const region = (typeof navigator !== 'undefined' ? navigator.language : 'en-US').split('-')[1]?.toUpperCase();
  const euro = ['DE', 'AT', 'FR', 'IT', 'ES', 'NL', 'BE', 'IE', 'PT', 'FI', 'LU', 'GR', 'SK', 'SI', 'EE', 'LV', 'LT', 'MT', 'CY', 'HR'];
  if (!region) return 'USD';
  if (euro.includes(region)) return 'EUR';
  const map: Record<string, string> = { US: 'USD', GB: 'GBP', CH: 'CHF', LI: 'CHF', CA: 'CAD', AU: 'AUD', NZ: 'NZD', JP: 'JPY', SE: 'SEK', NO: 'NOK', DK: 'DKK', PL: 'PLN', CZ: 'CZK', HU: 'HUF', IN: 'INR', SG: 'SGD', HK: 'HKD', MX: 'MXN', BR: 'BRL', ZA: 'ZAR' };
  return map[region] ?? 'USD';
};
