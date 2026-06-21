// ============================================
// API: Admin single review — edit / delete
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { getAdminContext } from '@/lib/admin';

function adminDb() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

const patchSchema = z.object({
  author: z.string().trim().min(1).max(100).optional(),
  text: z.string().trim().min(1).max(1000).optional(),
  rating: z.number().int().min(1).max(5).optional(),
  source: z.enum(['google', 'yandex', 'manual']).optional(),
  active: z.boolean().optional(),
  sort_order: z.number().int().optional(),
});

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const admin = await getAdminContext();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  const parsed = patchSchema.safeParse(await request.json());
  if (!parsed.success || Object.keys(parsed.data).length === 0) {
    return NextResponse.json({ error: 'Нет изменений' }, { status: 400 });
  }

  const { error } = await adminDb().from('reviews').update(parsed.data).eq('id', id);
  if (error) {
    console.error('[ADMIN REVIEWS] update error:', error);
    return NextResponse.json({ error: 'Не удалось сохранить' }, { status: 500 });
  }
  return NextResponse.json({ success: true });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const admin = await getAdminContext();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  const { error } = await adminDb().from('reviews').delete().eq('id', id);
  if (error) {
    console.error('[ADMIN REVIEWS] delete error:', error);
    return NextResponse.json({ error: 'Не удалось удалить' }, { status: 500 });
  }
  return NextResponse.json({ success: true });
}
