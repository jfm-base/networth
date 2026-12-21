import { describe, expect, it } from 'vitest';
import { isDue, lastSlot, nextSlot, type ReminderSchedule } from './schedule';

const base: ReminderSchedule = { frequency: 'weekly', weekday: 0, dayOfMonth: 1, hour: 18, timeZone: 'Europe/Berlin', anchor: '2026-01-01' };
const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString());

describe('reminder schedule', () => {
  it('weekly: Sundays 18:00 Berlin, across daylight saving', () => {
    // Wed 2026-03-25 → last Sun 22 Mar 18:00 CET (17:00Z), next Sun 29 Mar 18:00 CEST (16:00Z).
    const now = Date.parse('2026-03-25T12:00:00Z');
    expect(iso(lastSlot(base, now))).toBe('2026-03-22T17:00:00.000Z');
    expect(iso(nextSlot(base, now))).toBe('2026-03-29T16:00:00.000Z');
  });
  it('same day before the hour counts the previous week', () => {
    expect(iso(lastSlot(base, Date.parse('2026-03-29T15:00:00Z')))).toBe('2026-03-22T17:00:00.000Z');
    expect(iso(lastSlot(base, Date.parse('2026-03-29T16:00:00Z')))).toBe('2026-03-29T16:00:00.000Z');
  });
  it('biweekly counts from the anchor', () => {
    const s = { ...base, frequency: 'biweekly' as const, anchor: '2026-03-20' }; // first Sunday on/after: 22 Mar
    expect(iso(lastSlot(s, Date.parse('2026-04-01T00:00:00Z')))).toBe('2026-03-22T17:00:00.000Z');
    expect(iso(nextSlot(s, Date.parse('2026-04-01T00:00:00Z')))).toBe('2026-04-05T16:00:00.000Z');
  });
  it('monthly on the 31st uses the last day of short months', () => {
    const s = { ...base, frequency: 'monthly' as const, dayOfMonth: 31, hour: 9, timeZone: 'America/New_York' };
    expect(iso(nextSlot(s, Date.parse('2026-02-10T00:00:00Z')))).toBe('2026-02-28T14:00:00.000Z');
  });
  it('quarterly follows the anchor month', () => {
    const s = { ...base, frequency: 'quarterly' as const, dayOfMonth: 1, hour: 8, anchor: '2026-02-15' };
    expect(iso(nextSlot(s, Date.parse('2026-02-20T00:00:00Z')))).toBe('2026-05-01T06:00:00.000Z');
  });
  it('is due after a slot until something is updated', () => {
    const now = Date.parse('2026-03-25T12:00:00Z');
    expect(isDue(base, undefined, now)).toBe(true);
    expect(isDue(base, '2026-03-22T18:00:00Z', now)).toBe(false);
    expect(isDue(base, '2026-03-20T10:00:00Z', now)).toBe(true);
    expect(isDue(base, undefined, now, '2026-03-24T00:00:00Z')).toBe(false); // set up after the slot
    expect(isDue({ ...base, frequency: 'off' }, undefined, now)).toBe(false);
  });
});
