// ============================================
// Shared date validation for booking entry points
// (public booking, public lead, admin manual booking, availability lookup)
// ============================================
// Why: the availability trigger and get_unavailable_dates() loop day by day, so
// an unbounded range (e.g. 2000-01-01..9999-12-31) is a cheap way to tie up the
// database, and a malformed date string used to surface as a 500 / NaN price.

import { todayInTbilisi } from '@/lib/dates';

/** Longest single stay we accept (days, inclusive). A safety cap, not a business rule. */
export const MAX_STAY_DAYS = 180;
/** Widest window the public availability calendar may request (days, inclusive). */
export const MAX_AVAILABILITY_RANGE_DAYS = 400;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar date written as YYYY-MM-DD (rejects 2026-02-31 etc.). */
export function isValidIsoDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Inclusive number of days between two valid ISO dates. */
export function inclusiveDays(start: string, end: string): number {
  const ms = Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`);
  return Math.round(ms / 86_400_000) + 1;
}

export type StayDateError = 'format' | 'order' | 'past' | 'too_long';

export const STAY_DATE_MESSAGES: Record<StayDateError, string> = {
  format: 'Некорректная дата',
  order: 'Дата выезда раньше заезда',
  past: 'Нельзя забронировать прошедшую дату',
  too_long: `Слишком длинный срок: максимум ${MAX_STAY_DAYS} дней`,
};

/**
 * Validates a stay range. Returns null when OK, otherwise an error code.
 * `today` is injectable for tests; defaults to today in Asia/Tbilisi.
 */
export function validateStayDates(
  start: string,
  end: string,
  today: string = todayInTbilisi()
): StayDateError | null {
  if (!isValidIsoDate(start) || !isValidIsoDate(end)) return 'format';
  if (end < start) return 'order';
  if (start < today) return 'past';
  if (inclusiveDays(start, end) > MAX_STAY_DAYS) return 'too_long';
  return null;
}

/** Same as above but without the "not in the past" rule (editing an ongoing stay). */
export function validateStayRange(start: string, end: string): StayDateError | null {
  if (!isValidIsoDate(start) || !isValidIsoDate(end)) return 'format';
  if (end < start) return 'order';
  if (inclusiveDays(start, end) > MAX_STAY_DAYS) return 'too_long';
  return null;
}

/** Availability calendar window check. Null when OK. */
export function validateAvailabilityWindow(from: string, to: string): string | null {
  if (!isValidIsoDate(from) || !isValidIsoDate(to)) return 'from/to must be YYYY-MM-DD';
  if (to < from) return 'to must not be before from';
  if (inclusiveDays(from, to) > MAX_AVAILABILITY_RANGE_DAYS) {
    return `range too large (max ${MAX_AVAILABILITY_RANGE_DAYS} days)`;
  }
  return null;
}
