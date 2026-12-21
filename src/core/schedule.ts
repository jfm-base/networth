/**
 * Update-reminder schedule. Self-contained (no imports) and uses only erasable
 * TypeScript, so the GitHub Actions job can run this very file with Node.
 */

export type Frequency = 'off' | 'weekly' | 'biweekly' | 'monthly' | 'quarterly';

export interface ReminderSchedule {
  frequency: Frequency;
  /** 0 = Sunday … 6 = Saturday (weekly / biweekly). */
  weekday: number;
  /** 1–31; months that are shorter use their last day (monthly / quarterly). */
  dayOfMonth: number;
  /** Local hour, 0–23. */
  hour: number;
  /** IANA time zone the schedule is in, e.g. 'Europe/Berlin'. */
  timeZone: string;
  /** YYYY-MM-DD the schedule starts from: fixes which weeks (biweekly) and months (quarterly) count. */
  anchor: string;
}

export const FREQUENCY_LABEL: Record<Frequency, string> = {
  off: 'Off', weekly: 'Every week', biweekly: 'Every 2 weeks', monthly: 'Every month', quarterly: 'Every 3 months',
};

interface YMD { y: number; m: number; d: number } // m: 1–12

const ymdKey = (x: YMD) => Date.UTC(x.y, x.m - 1, x.d) / 86400000;
const fromKey = (k: number): YMD => {
  const t = new Date(k * 86400000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
};
const parseYMD = (s: string): YMD => {
  const [y, m, d] = s.split('-').map(Number);
  return { y, m, d };
};
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Wall-clock parts of an instant in a time zone. */
function zoned(t: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(new Date(t));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour') % 24, mi: get('minute'), s: get('second') };
}

/** The instant when it is `hour`:00 on day `x` in `timeZone`. */
export function zonedInstant(x: YMD, hour: number, timeZone: string): number {
  const wall = Date.UTC(x.y, x.m - 1, x.d, hour);
  let t = wall;
  for (let i = 0; i < 2; i++) {
    const z = zoned(t, timeZone);
    t += wall - Date.UTC(z.y, z.m - 1, z.d, z.h, z.mi, z.s);
  }
  return t;
}

/** Does the schedule fire on local day `x`? */
export function firesOn(s: ReminderSchedule, x: YMD): boolean {
  const a = parseYMD(s.anchor);
  switch (s.frequency) {
    case 'off': return false;
    case 'weekly': return new Date(ymdKey(x) * 86400000).getUTCDay() === s.weekday;
    case 'biweekly': {
      if (new Date(ymdKey(x) * 86400000).getUTCDay() !== s.weekday) return false;
      // First matching weekday on/after the anchor, then every 14 days from it.
      const first = ymdKey(a) + ((s.weekday - new Date(ymdKey(a) * 86400000).getUTCDay() + 7) % 7);
      return (((ymdKey(x) - first) % 14) + 14) % 14 === 0;
    }
    case 'monthly':
    case 'quarterly': {
      if (s.frequency === 'quarterly' && (((x.m - a.m) % 3) + 3) % 3 !== 0) return false;
      return x.d === Math.min(s.dayOfMonth, daysInMonth(x.y, x.m));
    }
  }
}

const SEARCH_DAYS = 100; // longer than any period

/** The most recent reminder time at or before `now` (ms), or null. */
export function lastSlot(s: ReminderSchedule, now: number = Date.now()): number | null {
  if (s.frequency === 'off') return null;
  const z = zoned(now, s.timeZone);
  const k = ymdKey(z);
  for (let i = 0; i <= SEARCH_DAYS; i++) {
    const day = fromKey(k - i);
    if (!firesOn(s, day)) continue;
    const t = zonedInstant(day, s.hour, s.timeZone);
    if (t <= now) return t;
  }
  return null;
}

/** The next reminder time after `now` (ms), or null. */
export function nextSlot(s: ReminderSchedule, now: number = Date.now()): number | null {
  if (s.frequency === 'off') return null;
  const k = ymdKey(zoned(now, s.timeZone));
  for (let i = 0; i <= SEARCH_DAYS; i++) {
    const day = fromKey(k + i);
    if (!firesOn(s, day)) continue;
    const t = zonedInstant(day, s.hour, s.timeZone);
    if (t > now) return t;
  }
  return null;
}

/**
 * Is an update due? Yes once a reminder time has passed with no update since.
 * A schedule set up after its last slot (anchor later than it) doesn't count it.
 */
export function isDue(s: ReminderSchedule, lastDoneAt: string | undefined, now: number = Date.now(), createdAt?: string): boolean {
  const slot = lastSlot(s, now);
  if (slot === null) return false;
  if (createdAt && Date.parse(createdAt) > slot) return false;
  return !lastDoneAt || Date.parse(lastDoneAt) < slot;
}
