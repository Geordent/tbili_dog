// ============================================
// Text of a booking refused by the DB trigger (validate_booking).
// Migration 027: home visits clash with the sitter's day ("ситтер ...").
// These reasons are written for people, so they are shown as they are;
// other trigger errors keep their own handling (closed days, no places).
// ============================================

/**
 * Reason for a home visit that clashes with the sitter's day, or null.
 * `forAdmin` drops the advice meant for the client ("Выберите другое время").
 */
export function visitBusyReason(message: string | null | undefined, forAdmin = false): string | null {
  if (!message || !/ситтер/i.test(message)) return null;
  let text = message.replace(/^.*?Booking not available:\s*/i, '').trim();
  if (forAdmin) text = text.replace(/\.\s*Выберите друг\S+ (время|день)\.?$/i, '');
  return text;
}
