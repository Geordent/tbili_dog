// ============================================
// Anti-spam for the public booking forms (/api/leads, /api/bookings).
//   1. Honeypot: a hidden "website" field humans never fill.
//   2. Vercel BotID (invisible challenge, client: src/instrumentation-client.ts).
//   3. Rate limits in the database (migration 025): per phone and per IP hash.
// Every external check FAILS OPEN: if BotID or the RPC is unavailable the
// request goes through (a lost client costs more than one spam message).
// ============================================

import { createHmac, randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { checkBotId } from 'botid/server';

export const HONEYPOT_FIELD = 'website';
export const MAX_PER_PHONE_PER_HOUR = 3;
export const MAX_PER_IP_PER_HOUR = 10;

/** True when the hidden honeypot field came back filled (a bot). */
export function isHoneypotFilled(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  const v = (body as Record<string, unknown>)[HONEYPOT_FIELD];
  return typeof v === 'string' ? v.trim() !== '' : v != null && v !== false;
}

/** Digits only, so "+995 555 12-34-56" and "+995555123456" count as one phone. */
export function normalizePhoneForLimit(phone: string | null | undefined): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= 6 ? digits.slice(0, 32) : null;
}

/** Salted hash: the raw IP is never stored. */
export function hashIp(ip: string, salt: string): string | null {
  if (!ip || ip === 'unknown') return null;
  return createHmac('sha256', salt || 'tbilidog').update(ip).digest('hex').slice(0, 32);
}

/** A plausible fake reference, so a bot cannot tell it was dropped. */
export function fakeRef(): string {
  return randomUUID().slice(0, 8).toUpperCase();
}

/** BotID verdict. True only when BotID positively says "bot". */
export async function isBotRequest(): Promise<boolean> {
  try {
    const verdict = await checkBotId();
    return verdict.isBot && !verdict.isVerifiedBot;
  } catch (e) {
    console.error('[FORM-GUARD] BotID check failed (allowing):', e);
    return false;
  }
}

export type LimitResult = 'ok' | 'phone_limit' | 'ip_limit';

export const LIMIT_MESSAGES: Record<Exclude<LimitResult, 'ok'>, string> = {
  phone_limit:
    'С этого номера уже отправлено несколько заявок за последний час. Мы скоро свяжемся с вами. Если срочно, напишите нам в Telegram.',
  ip_limit: 'Слишком много заявок с вашего устройства. Попробуйте через час или напишите нам в Telegram.',
};

/**
 * An open (pending) request for the same client, dog and dates, if any.
 * Returns its booking id so a resend answers with the existing reference.
 */
export async function findOpenDuplicate(
  db: SupabaseClient,
  profileId: string,
  petId: string,
  startDate: string,
  endDate: string
): Promise<string | null> {
  const { data } = await db
    .from('bookings')
    .select('id')
    .eq('user_id', profileId)
    .eq('pet_id', petId)
    .eq('start_date', startDate)
    .eq('end_date', endDate)
    .eq('status', 'pending')
    .limit(1)
    .maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

/** Records the submission or refuses it (database-side limit, migration 025). */
export async function registerSubmission(
  db: SupabaseClient,
  kind: 'lead' | 'booking',
  ip: string,
  phone: string
): Promise<LimitResult> {
  const salt = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  const { data, error } = await db.rpc('register_form_submission', {
    p_kind: kind,
    p_ip_hash: hashIp(ip, salt),
    p_phone: normalizePhoneForLimit(phone),
    p_max_per_phone: MAX_PER_PHONE_PER_HOUR,
    p_max_per_ip: MAX_PER_IP_PER_HOUR,
  });
  if (error) {
    console.error('[FORM-GUARD] rate-limit RPC failed (allowing):', error.message);
    return 'ok';
  }
  return data === 'phone_limit' || data === 'ip_limit' ? data : 'ok';
}
