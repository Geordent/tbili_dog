// ============================================
// API: Admin manages a client's login account
//   POST   { action: 'set_password', password }  new password (+ confirms email)
//   POST   { action: 'confirm_email' }           mark the email as confirmed
//   DELETE                                       delete the login account
// Admin-only. A client with bookings keeps the profile and history (only the
// login is removed); admins and the caller cannot be deleted.
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { getAdminContext } from '@/lib/admin';
import { planAccountDelete, validateNewPassword } from '@/lib/user-access';

function adminDb() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

type Db = ReturnType<typeof adminDb>;

async function loadTarget(db: Db, profileId: string) {
  const { data: profile } = await db
    .from('profiles')
    .select('id, auth_user_id, role')
    .eq('id', profileId)
    .maybeSingle();
  if (!profile) return null;
  const { count } = await db
    .from('bookings')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', profileId);
  return {
    profileId: profile.id as string,
    authUserId: (profile.auth_user_id as string | null) ?? null,
    isAdmin: profile.role === 'admin',
    bookingsCount: count ?? 0,
  };
}

const postSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('set_password'), password: z.string() }),
  z.object({ action: z.literal('confirm_email') }),
]);

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await getAdminContext();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'Некорректный клиент' }, { status: 400 });
  }
  const parsed = postSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Некорректные данные' }, { status: 400 });

  const db = adminDb();
  const target = await loadTarget(db, id);
  if (!target) return NextResponse.json({ error: 'Клиент не найден' }, { status: 404 });
  if (!target.authUserId) {
    return NextResponse.json({ error: 'У клиента нет аккаунта для входа' }, { status: 409 });
  }

  if (parsed.data.action === 'set_password') {
    const pwError = validateNewPassword(parsed.data.password);
    if (pwError) return NextResponse.json({ error: pwError }, { status: 400 });
    // Confirm the email too: otherwise a user stuck on the confirmation
    // email still could not sign in with the new password.
    const { error } = await db.auth.admin.updateUserById(target.authUserId, {
      password: parsed.data.password,
      email_confirm: true,
    });
    if (error) {
      console.error('[ADMIN ACCESS] set password failed:', error.message);
      return NextResponse.json({ error: 'Не удалось сменить пароль' }, { status: 500 });
    }
    console.log(`[ADMIN ACCESS] password set for profile ${id} by admin ${admin.profileId}`);
    return NextResponse.json({ success: true });
  }

  const { error } = await db.auth.admin.updateUserById(target.authUserId, { email_confirm: true });
  if (error) {
    console.error('[ADMIN ACCESS] confirm email failed:', error.message);
    return NextResponse.json({ error: 'Не удалось подтвердить почту' }, { status: 500 });
  }
  return NextResponse.json({ success: true });
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await getAdminContext();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'Некорректный клиент' }, { status: 400 });
  }

  const db = adminDb();
  const target = await loadTarget(db, id);
  if (!target) return NextResponse.json({ error: 'Клиент не найден' }, { status: 404 });

  const plan = planAccountDelete(target, admin.profileId);
  if (!plan.ok) return NextResponse.json({ error: plan.error }, { status: 409 });
  const authUserId = target.authUserId!;

  if (plan.mode === 'unlink') {
    // Detach first so the CASCADE from auth.users cannot reach the profile.
    const { error: unlinkError } = await db
      .from('profiles')
      .update({ auth_user_id: null })
      .eq('id', id)
      .eq('auth_user_id', authUserId);
    if (unlinkError) {
      console.error('[ADMIN ACCESS] unlink failed:', unlinkError.message);
      return NextResponse.json({ error: 'Не удалось удалить аккаунт' }, { status: 500 });
    }
  }

  const { error } = await db.auth.admin.deleteUser(authUserId);
  if (error) {
    console.error('[ADMIN ACCESS] delete user failed:', error.message);
    if (plan.mode === 'unlink') {
      // Put the link back so the account keeps working as before.
      await db.from('profiles').update({ auth_user_id: authUserId }).eq('id', id);
    }
    return NextResponse.json({ error: 'Не удалось удалить аккаунт' }, { status: 500 });
  }

  console.log(`[ADMIN ACCESS] account ${plan.mode} for profile ${id} by admin ${admin.profileId}`);
  return NextResponse.json({ success: true, mode: plan.mode });
}
