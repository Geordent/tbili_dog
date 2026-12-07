// ============================================
// API: one seasonal price period (admin only)
// PATCH  { active } — switch on/off (switching on re-checks overlaps)
// DELETE — remove. Always safe: bookings keep their stored price.
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { getAdminContext } from '@/lib/admin';
import { validatePeriodInput } from '@/lib/pricing-calc';
import { listPeriods } from '@/lib/price-periods-admin';

function adminDb() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

const UUID = /^[0-9a-f-]{36}$/i;

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getAdminContext())) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'Период не найден' }, { status: 404 });

  const parsed = z.object({ active: z.boolean() }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Некорректные данные' }, { status: 400 });

  const all = await listPeriods();
  const current = all.find((p) => p.id === id);
  if (!current) return NextResponse.json({ error: 'Период не найден' }, { status: 404 });

  if (parsed.data.active && !current.active) {
    // Overlap check only (an ended period may still be switched on for history).
    const others = all.filter((p) => p.id !== id);
    const problem = validatePeriodInput(current, others, '0000-01-01');
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  }

  const { error } = await adminDb().from('price_periods').update({ active: parsed.data.active }).eq('id', id);
  if (error) {
    console.error('[ADMIN PERIODS] update error:', error);
    return NextResponse.json({ error: 'Не удалось сохранить' }, { status: 500 });
  }
  return NextResponse.json({ periods: await listPeriods() });
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getAdminContext())) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'Период не найден' }, { status: 404 });

  const { error } = await adminDb().from('price_periods').delete().eq('id', id);
  if (error) {
    console.error('[ADMIN PERIODS] delete error:', error);
    return NextResponse.json({ error: 'Не удалось удалить' }, { status: 500 });
  }
  return NextResponse.json({ periods: await listPeriods() });
}
