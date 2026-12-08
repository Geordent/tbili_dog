// ============================================
// Which client profile a booking request from the site belongs to.
// Used by /api/bookings and /api/leads.
//
// Signed in: ALWAYS the profile of the signed-in account. The phone from the
//   form only fills an empty phone on that profile (when nobody else has it).
//   Before, the server looked the profile up by the typed phone, so a typo or
//   someone else's number put the booking into a stranger's cabinet.
// Not signed in (guest): the profile with that phone, but only a GUEST one.
//   A phone that belongs to a registered account is refused: the person has
//   to sign in, otherwise anyone could add bookings to another client's cabinet.
// ============================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseServer } from '@/lib/supabase/server';

export interface ClientInput {
  fullName: string;
  phone: string;
  telegramUsername?: string | null;
}

export type ResolveResult =
  | { ok: true; profileId: string; signedIn: boolean }
  | { ok: false; status: number; error: string };

export const PHONE_REGISTERED_MESSAGE =
  'Этот номер привязан к аккаунту на сайте. Войдите в аккаунт и отправьте заявку ещё раз.';

/** Auth user id of the current session, or null for a guest. Never throws. */
export async function sessionUserId(): Promise<string | null> {
  try {
    const supabase = await createSupabaseServer();
    const { data } = await supabase.auth.getUser();
    return data.user?.id ?? null;
  } catch {
    return null;
  }
}

/** Guest decision for an existing profile with the typed phone (pure, tested). */
export function guestDecision(
  phoneProfile: { id: string; auth_user_id: string | null } | null
): 'create' | 'reuse' | 'refuse' {
  if (!phoneProfile) return 'create';
  return phoneProfile.auth_user_id ? 'refuse' : 'reuse';
}

export async function resolveClientProfile(
  db: SupabaseClient,
  authUserId: string | null,
  input: ClientInput
): Promise<ResolveResult> {
  if (authUserId) return resolveSignedIn(db, authUserId, input);
  return resolveGuest(db, input);
}

async function resolveSignedIn(db: SupabaseClient, authUserId: string, input: ClientInput): Promise<ResolveResult> {
  const { data: own } = await db
    .from('profiles')
    .select('id, phone')
    .eq('auth_user_id', authUserId)
    .maybeSingle();

  if (own) {
    if (!own.phone && input.phone) {
      // Fill an empty phone; ignore a UNIQUE clash (the number is someone
      // else's), the booking still goes to this account.
      const { error } = await db.from('profiles').update({ phone: input.phone }).eq('id', own.id);
      if (error && error.code !== '23505') console.error('[CLIENT] phone fill failed:', error.message);
    }
    return { ok: true, profileId: own.id as string, signedIn: true };
  }

  // Signed in but no profile yet (first visit straight to the form).
  const create = (phone: string | null) =>
    db
      .from('profiles')
      .insert({
        auth_user_id: authUserId,
        full_name: input.fullName,
        phone,
        telegram_username: input.telegramUsername || null,
      })
      .select('id')
      .single();

  let { data: created, error } = await create(input.phone || null);
  if (error?.code === '23505') {
    // Either the phone is taken or a parallel request created the profile.
    const { data: raced } = await db.from('profiles').select('id').eq('auth_user_id', authUserId).maybeSingle();
    if (raced) return { ok: true, profileId: raced.id as string, signedIn: true };
    ({ data: created, error } = await create(null));
  }
  if (error || !created) {
    console.error('[CLIENT] profile create failed:', error?.message);
    return { ok: false, status: 500, error: 'Не удалось создать клиента' };
  }
  return { ok: true, profileId: created.id as string, signedIn: true };
}

async function resolveGuest(db: SupabaseClient, input: ClientInput): Promise<ResolveResult> {
  const { data: byPhone } = await db
    .from('profiles')
    .select('id, auth_user_id')
    .eq('phone', input.phone)
    .maybeSingle();

  const decision = guestDecision(byPhone as { id: string; auth_user_id: string | null } | null);
  if (decision === 'refuse') return { ok: false, status: 409, error: PHONE_REGISTERED_MESSAGE };
  if (decision === 'reuse') {
    // Guest record: keep the latest name the person gave.
    await db.from('profiles').update({ full_name: input.fullName }).eq('id', byPhone!.id);
    return { ok: true, profileId: byPhone!.id as string, signedIn: false };
  }

  const { data: created, error } = await db
    .from('profiles')
    .insert({
      full_name: input.fullName,
      phone: input.phone,
      telegram_username: input.telegramUsername || null,
    })
    .select('id')
    .single();
  if (created) return { ok: true, profileId: created.id as string, signedIn: false };

  // A concurrent first request with the same phone won the UNIQUE insert.
  const { data: raced } = await db.from('profiles').select('id, auth_user_id').eq('phone', input.phone).maybeSingle();
  if (raced && !raced.auth_user_id) return { ok: true, profileId: raced.id as string, signedIn: false };
  if (raced) return { ok: false, status: 409, error: PHONE_REGISTERED_MESSAGE };
  console.error('[CLIENT] guest profile create failed:', error?.message);
  return { ok: false, status: 500, error: 'Не удалось создать клиента' };
}
