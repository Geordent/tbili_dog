// ============================================
// Phone helpers (shared, server + client safe)
// ============================================

/** Digits-only form of a phone (drops +, spaces, punctuation). */
export function normalizePhone(input: string | null | undefined): string {
  return (input ?? '').replace(/\D/g, '');
}

/**
 * Canonical full international digits used to match a profile to a
 * telegram_threads row. A bare Georgian national number (exactly 9 digits, no
 * country code) is prefixed with `995` so it matches the country-code-qualified
 * number Telegram stores; numbers that already carry a country code are left
 * as-is. Returns '' for empty input.
 *
 * Exact equality on this value replaces the previous last-9-digits suffix
 * (`LIKE '%last9'`) match, which could link two different people whose numbers
 * share the same trailing 9 digits (e.g. +995 vs +7) — causing a booking
 * notification to be delivered to the wrong Telegram user.
 */
export function toFullPhone(input: string | null | undefined): string {
  const digits = normalizePhone(input);
  return digits.length === 9 ? `995${digits}` : digits;
}
