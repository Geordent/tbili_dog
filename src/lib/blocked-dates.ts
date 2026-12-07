// ============================================
// Closed days (blocked_dates): shared validation + types.
// Pure, no I/O: used by the admin API and unit tests. The DB re-checks the
// range (end >= start, <= 366 days) as a safety net.
// ============================================

import { isValidIsoDate, inclusiveDays } from '@/lib/booking-dates';

export interface BlockedRange {
  id: string;
  start_date: string; // YYYY-MM-DD
  end_date: string;
  reason: string;
  created_at?: string;
}

export const MAX_BLOCK_DAYS = 367; // DB: end - start <= 366
export const MAX_REASON_LENGTH = 200;

export interface BlockInput {
  start_date: string;
  end_date: string;
  reason: string;
}

/** Human-readable problem, or null when the input is fine. `today` is a Tbilisi YYYY-MM-DD. */
export function validateBlockInput(input: BlockInput, today: string): string | null {
  if (!isValidIsoDate(input.start_date) || !isValidIsoDate(input.end_date)) {
    return 'Укажите даты в формате ГГГГ-ММ-ДД';
  }
  if (input.end_date < input.start_date) return 'Дата конца раньше даты начала';
  if (input.start_date < today) return 'Нельзя закрыть прошедшие дни';
  if (inclusiveDays(input.start_date, input.end_date) > MAX_BLOCK_DAYS) {
    return 'Слишком длинный период (максимум около года)';
  }
  if (input.reason.length > MAX_REASON_LENGTH) return `Причина длиннее ${MAX_REASON_LENGTH} символов`;
  return null;
}
