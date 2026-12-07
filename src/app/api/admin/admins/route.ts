// ============================================
// API: Admin management (list / add / remove admins)
// Admin-only. Adds/removes the 'admin' role on existing profiles.
// A user must already be registered (have an account) to become an admin.
// At least one admin must always remain.
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { getAdminContext, listAdmins, findAuthUserByEmail } from '@/lib/admin';

function adminDb() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

// GET — list current admins
export async function GET() {
  const admin = await getAdminContext();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return NextResponse.json({ admins: await listAdmins(), selfProfileId: admin.profileId });
}

const addSchema = z.object({ email: z.string().trim().email() });

// POST — grant admin to a registered user (by email)
export async function POST(request: NextRequest) {
  const admin = await getAdminContext();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const parsed = addSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: 'Введите корректный email' }, { status: 400 });
  }

  const user = await findAuthUserByEmail(parsed.data.email);
  if (!user) {
    return NextResponse.json(
      { error: 'Пользователь с таким email не зарегистрирован. Попросите его сначала войти на сайте.' },
      { status: 404 }
    );
  }

  const db = adminDb();
  const { data: existing } = await db
    .from('profiles')
    .select('id')
    .eq('auth_user_id', user.id)
    .single();

  const { error } = existing
    ? await db.from('profiles').update({ role: 'admin' }).eq('id', existing.id)
    : await db.from('profiles').insert({
        auth_user_id: user.id,
        full_name: user.fullName || user.email.split('@')[0] || 'Admin',
        phone: null, // '' collided on UNIQUE(phone) — migration 019
        role: 'admin',
      });

  if (error) {
    console.error('[ADMIN] add admin error:', error);
    return NextResponse.json({ error: 'Не удалось назначить администратора' }, { status: 500 });
  }

  return NextResponse.json({ admins: await listAdmins(), selfProfileId: admin.profileId });
}

const delSchema = z.object({ profileId: z.string().uuid() });

// DELETE — revoke admin (never below one admin)
export async function DELETE(request: NextRequest) {
  const admin = await getAdminContext();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const parsed = delSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: 'Некорректный запрос' }, { status: 400 });
  }

  const db = adminDb();

  const { count } = await db
    .from('profiles')
    .select('id', { count: 'exact', head: true })
    .eq('role', 'admin');
  if ((count ?? 0) <= 1) {
    return NextResponse.json(
      { error: 'Нельзя удалить последнего администратора' },
      { status: 400 }
    );
  }

  const { data: target } = await db
    .from('profiles')
    .select('id, role')
    .eq('id', parsed.data.profileId)
    .single();
  if (!target || target.role !== 'admin') {
    return NextResponse.json({ error: 'Это не администратор' }, { status: 400 });
  }

  const { error } = await db
    .from('profiles')
    .update({ role: 'user' })
    .eq('id', parsed.data.profileId);
  if (error) {
    console.error('[ADMIN] remove admin error:', error);
    return NextResponse.json({ error: 'Не удалось снять администратора' }, { status: 500 });
  }

  return NextResponse.json({ admins: await listAdmins(), selfProfileId: admin.profileId });
}
