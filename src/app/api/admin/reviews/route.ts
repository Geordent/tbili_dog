// ============================================
// API: Admin reviews — list all + create
// Admin-only. Powers the /admin/reviews manager.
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

export async function GET() {
  const admin = await getAdminContext();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { data } = await adminDb()
    .from('reviews')
    .select('id, author, text, rating, source, sort_order, active')
    .order('sort_order', { ascending: true });

  return NextResponse.json({ reviews: data ?? [] });
}

const reviewSchema = z.object({
  author: z.string().trim().min(1).max(100),
  text: z.string().trim().min(1).max(1000),
  rating: z.number().int().min(1).max(5).default(5),
  source: z.enum(['google', 'yandex', 'manual']).default('manual'),
  active: z.boolean().default(true),
});

export async function POST(request: NextRequest) {
  const admin = await getAdminContext();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const parsed = reviewSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: 'Проверьте поля' }, { status: 400 });
  }

  const db = adminDb();
  // New reviews go to the end.
  const { data: last } = await db
    .from('reviews')
    .select('sort_order')
    .order('sort_order', { ascending: false })
    .limit(1)
    .maybeSingle();
  const sortOrder = ((last?.sort_order as number) ?? 0) + 1;

  const { data, error } = await db
    .from('reviews')
    .insert({ ...parsed.data, sort_order: sortOrder })
    .select('id')
    .single();

  if (error || !data) {
    console.error('[ADMIN REVIEWS] create error:', error);
    return NextResponse.json({ error: 'Не удалось сохранить отзыв' }, { status: 500 });
  }
  return NextResponse.json({ success: true, id: data.id });
}
