import { emptyData, type AppData, type Settings } from './types';

/** Settings that belong to this device (secrets, sync state) and never travel in a backup. */
export const DEVICE_SETTINGS = ['finnhubKey', 'githubBackup'] as const;
type DeviceKey = (typeof DEVICE_SETTINGS)[number];
export const deviceSettings = (s: Settings): Pick<Settings, DeviceKey> => ({ finnhubKey: s.finnhubKey, githubBackup: s.githubBackup });

/**
 * Backup file format. Versioned so a future app (web, Capacitor or native Swift)
 * can import it. Bump SCHEMA_VERSION and add a migration in `migrate` when the
 * shape changes; never repurpose a field.
 */
export const SCHEMA_VERSION = 2;
export const APP_ID = 'networth-tracker';

export interface BackupFile {
  app: typeof APP_ID;
  schemaVersion: number;
  exportedAt: string;
  data: Omit<AppData, 'settings'> & { settings: Omit<Settings, DeviceKey> };
}

export const toBackup = (data: AppData): BackupFile => {
  const { finnhubKey: _k, githubBackup: _g, ...settings } = data.settings;
  return {
    app: APP_ID,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    data: { accounts: data.accounts, holdings: data.holdings, snapshots: data.snapshots, settings },
  };
};

export class ImportError extends Error {}

export const fromBackup = (raw: unknown, keep: Pick<Settings, DeviceKey> = {}): AppData => {
  const f = raw as Partial<BackupFile>;
  if (!f || f.app !== APP_ID || typeof f.schemaVersion !== 'number' || !f.data) {
    throw new ImportError('This file is not a Net Worth backup.');
  }
  if (f.schemaVersion > SCHEMA_VERSION) {
    throw new ImportError('This backup was made by a newer version of the app. Update the app and try again.');
  }
  const d = migrate(f.schemaVersion, f.data);
  if (!Array.isArray(d.accounts) || !Array.isArray(d.holdings) || typeof d.snapshots !== 'object') {
    throw new ImportError('The backup file is damaged.');
  }
  const { finnhubKey: _k, githubBackup: _g, ...imported } = (d.settings ?? {}) as Settings;
  return { ...emptyData(), ...d, settings: { ...imported, ...keep } };
};

/**
 * Upgrade data saved by an older version.
 * v1 -> v2: currencies were added. Everything before was in US dollars.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const migrate = (from: number, data: any): AppData => {
  const d = { ...data };
  if (from < 2) {
    d.accounts = (d.accounts ?? []).map((a: Record<string, unknown>) => ({ currency: 'USD', ...a }));
    d.settings = { baseCurrency: 'USD', ...(d.settings ?? {}) };
  }
  return d as AppData;
};

const csvCell = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Long-format history for spreadsheets: one row per account per recorded day. */
export const historyCSV = (data: AppData): string => {
  const rows = [['date', 'account', 'institution', 'category', 'type', 'currency', 'value']];
  const byId = new Map(data.accounts.map((a) => [a.id, a]));
  const all = Object.values(data.snapshots).flat().sort((a, b) => a.date.localeCompare(b.date));
  for (const s of all) {
    const a = byId.get(s.accountId);
    if (!a) continue;
    rows.push([s.date, a.name, a.institution, a.category, a.subtype, a.currency || 'USD', s.value.toFixed(2)]);
  }
  return rows.map((r) => r.map(csvCell).join(',')).join('\n');
};
