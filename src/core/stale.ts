import { activeAccounts, holdingsOf } from './calc';
import type { Account, AppData } from './types';

export const DEFAULT_STALE_DAYS = 60;
export const STALE_CHOICES = [0, 30, 60, 90, 180];

/**
 * When you last entered or confirmed this account's value. Automatic price
 * refreshes don't count: they don't tell you the share counts are still right.
 */
export const lastReviewed = (data: AppData, a: Account): string => {
  if (a.reviewedAt) return a.reviewedAt;
  // Older data, from before reviewedAt existed.
  if (a.tracking === 'balance') return a.balanceUpdatedAt ?? a.createdAt;
  const manual = holdingsOf(data, a.id).filter((h) => h.priceSource === 'manual').map((h) => h.priceUpdatedAt ?? '');
  return [a.createdAt, a.balanceUpdatedAt ?? '', ...manual].sort().at(-1)!;
};

export const daysSince = (iso: string, now = Date.now()) => Math.floor((now - new Date(iso).getTime()) / 86400000);

export interface StaleAccount { account: Account; days: number }

/** Open accounts not updated for more than `days` days (none when `days` is 0), oldest first. */
export const staleAccounts = (data: AppData, days = data.settings.staleDays ?? DEFAULT_STALE_DAYS, now = Date.now()): StaleAccount[] => {
  if (!days) return [];
  return activeAccounts(data)
    .map((account) => ({ account, days: daysSince(lastReviewed(data, account), now) }))
    .filter((s) => s.days > days)
    .sort((x, y) => y.days - x.days);
};
