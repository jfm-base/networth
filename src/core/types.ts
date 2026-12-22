import type { CashGoal } from './cashGoal';
import type { RetirementPlan } from './retirement';
import type { ReminderSchedule } from './schedule';
// Core data model. Kept free of UI code so it can be ported (e.g. to Swift) one-to-one.

export type ISODate = string; // 'YYYY-MM-DD' (local calendar day)

export type Category = 'cash' | 'investment' | 'property' | 'credit' | 'loan';

export const ASSET_CATEGORIES: Category[] = ['cash', 'investment', 'property'];
export const LIABILITY_CATEGORIES: Category[] = ['credit', 'loan'];

export const CATEGORY_LABEL: Record<Category, string> = {
  cash: 'Cash',
  investment: 'Investments',
  property: 'Property & Other Assets',
  credit: 'Credit Cards',
  loan: 'Loans',
};

export const SUBTYPES: Record<Category, string[]> = {
  cash: ['Checking', 'Savings', 'Money Market', 'CD', 'Cash'],
  investment: ['Brokerage', 'Roth IRA', 'Traditional IRA', '401(k)', 'Roth 401(k)', '403(b)', 'HSA', '529 Plan', 'Crypto', 'Other'],
  property: ['Real Estate', 'Vehicle', 'Other Asset'],
  credit: ['Credit Card'],
  loan: ['Mortgage', 'Auto Loan', 'Student Loan', 'Personal Loan', 'HELOC', 'Other Loan'],
};

export const isLiability = (c: Category) => c === 'credit' || c === 'loan';

export type AssetClass = 'equity' | 'fixedIncome' | 'cash' | 'alternatives';
export const ASSET_CLASSES: AssetClass[] = ['equity', 'fixedIncome', 'cash', 'alternatives'];
export const ASSET_CLASS_LABEL: Record<AssetClass, string> = {
  equity: 'Equities',
  fixedIncome: 'Fixed Income',
  cash: 'Cash',
  alternatives: 'Alternatives',
};

/** Percentages per asset class, summing to 100. */
export type Allocation = Record<AssetClass, number>;

export interface Account {
  id: string;
  name: string;
  institution: string;
  category: Category;
  subtype: string;
  /** ISO 4217 code of the account's currency; balances, history and limits are in it. */
  currency: string;
  /**
   * 'balance': value is entered directly (bank accounts, cards, loans, or an
   * investment account you only track by total).
   * 'holdings': value = sum of holdings (investment accounts only).
   */
  tracking: 'balance' | 'holdings';
  /** Current balance for 'balance' accounts. Liabilities are stored as positive amounts owed. */
  balance: number;
  /** Allocation used for 'balance'-tracked investment accounts. */
  allocation?: Allocation;
  /** Optional credit limit (credit cards) for the utilization bar. */
  creditLimit?: number;
  note?: string;
  createdAt: string; // ISO timestamp
  closed?: boolean;
  balanceUpdatedAt?: string; // ISO timestamp
  /** Last time you entered or confirmed this account's value (not automatic price refreshes). */
  reviewedAt?: string;
}

export interface Holding {
  id: string;
  accountId: string;
  /** Ticker, e.g. 'VTI'. Optional for things with no public price. */
  symbol?: string;
  name: string;
  shares: number;
  price: number;
  /** Currency the price is quoted in, when it differs from the account's (e.g. a USD ETF in a EUR account). */
  currency?: string;
  /** 'auto' prices are refreshed from the quote provider; 'manual' are typed in. */
  priceSource: 'auto' | 'manual';
  priceUpdatedAt?: string;
  /** Total cost basis (optional), for unrealized gain. */
  costBasis?: number;
  allocation: Allocation;
}

export interface HoldingSnap {
  holdingId: string;
  symbol?: string;
  name: string;
  shares: number;
  price: number;
  /** In the holding's currency (see `currency`, else the account's). */
  value: number;
  currency?: string;
  allocation: Allocation;
}

/** One value per account per day, in the account's currency; the latest write for a day wins. */
export interface Snapshot {
  accountId: string;
  date: ISODate;
  value: number;
  /** Present when recorded from a holdings-tracked account. */
  holdings?: HoldingSnap[];
}

/** Automatic backups to a private GitHub repository. Device-local: never exported. */
export interface GitHubBackupConfig {
  owner: string;
  repo: string;
  /** Fine-grained personal access token with Contents read/write on this one repo. */
  token: string;
  enabled: boolean;
  lastBackupAt?: string;
  /** When the access token expires (YYYY-MM-DD), as shown on GitHub. GitHub doesn't tell the app. */
  tokenExpiresAt?: string;
  /** Hash of the last uploaded data, to skip uploads when nothing changed. */
  lastHash?: string;
  lastError?: string;
  /** Sync with other devices through sync/data.json (default on). */
  sync?: boolean;
  lastSyncAt?: string;
  syncError?: string;
}

/** Web Push for update reminders, sent by a GitHub Actions job. Device-local: never exported. */
export interface PushConfig {
  /** VAPID key pair (P-256): public key as raw base64url, private key as the JWK "d" value. */
  publicKey: string;
  privateKey: string;
  /** PushSubscription.toJSON() for this device. */
  subscription: { endpoint: string; keys?: Record<string, string> };
  enabled: boolean;
  /** Last time reminders/config.json was written to the backup repository. */
  syncedAt?: string;
  /** Hash of what was last written, to skip identical writes. */
  syncedHash?: string;
  lastError?: string;
  testNonce?: string;
}

export interface ReminderSettings extends ReminderSchedule {
  /** When the schedule was last changed; a reminder time before it doesn't count as missed. */
  setAt: string;
}

export interface Settings {
  /** Day contribution tracking began; earlier changes can't be split into contributions and growth. */
  contributionsSince?: ISODate;
  /** Target asset allocation for investment accounts (percent per class). */
  targetAllocation?: Allocation;
  /** Cash savings goal (bank accounts plus brokerage cash), kept apart from the target allocation. */
  cashGoal?: CashGoal;
  /** Drift, in percentage points, before a class is flagged. Default 5. */
  driftBand?: number;
  /** How often to be reminded to update balances and holdings. */
  reminders?: ReminderSettings;
  /** Last time a balance or holding was entered (not automatic price refreshes). */
  lastUpdateAt?: string;
  push?: PushConfig;
  /** Passphrase that encrypts backups (GitHub and exported files). Device-local: never exported. */
  backupPassphrase?: string;
  /** Face ID lock for this device. Device-local: never exported. */
  lock?: { credentialId: string; afterMinutes: number };
  /** Reporting currency for totals, charts and allocation. */
  baseCurrency?: string;
  /** Number/date format locale, e.g. 'de-DE'. Empty/undefined = device default. */
  locale?: string;
  finnhubKey?: string;
  githubBackup?: GitHubBackupConfig;
  lastPriceRefresh?: string;
  lastBackupAt?: string;
  hideAmounts?: boolean;
  /** Flag accounts not updated for this many days (0 = off). Default 60. */
  staleDays?: number;
  /** When the stale-accounts banner was last dismissed (it returns after 14 days). */
  staleDismissedAt?: string;
  /** Light, dark, or follow the device (default). */
  theme?: 'system' | 'light' | 'dark';
  /** Retirement readiness plan. */
  retirement?: RetirementPlan;
}

export interface AppData {
  accounts: Account[];
  holdings: Holding[];
  /** Keyed by accountId, each list sorted ascending by date. */
  snapshots: Record<string, Snapshot[]>;
  /** Money added to (+) or withdrawn from (−) investment accounts. Keyed by accountId, sorted by date. */
  flows?: Record<string, Flow[]>;
  settings: Settings;
}

/** A contribution (+) or withdrawal (−), in the account's currency. */
export interface Flow {
  id: string;
  accountId: string;
  date: ISODate;
  amount: number;
  /** 'update': entered in the update flow; 'manual': added on the account page. */
  source: 'update' | 'manual';
  note?: string;
}

export const emptyData = (): AppData => ({ accounts: [], holdings: [], snapshots: {}, flows: {}, settings: {} });
