// ============================================
// Date helpers (business timezone: Asia/Tbilisi)
// ============================================

/**
 * Today's date as `YYYY-MM-DD` in the business timezone (Asia/Tbilisi).
 * Used to reject bookings placed on a past date — comparing ISO date strings
 * is chronological, so `startDate < todayInTbilisi()` means "in the past".
 */
export function todayInTbilisi(): string {
  // en-CA formats as YYYY-MM-DD; the timeZone keeps "today" correct near midnight.
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tbilisi' }).format(new Date());
}
