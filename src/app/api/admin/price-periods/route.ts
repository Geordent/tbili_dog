// ============================================
// API: seasonal price periods (admin only)
// GET  — all periods (incl. inactive / past), newest first
// POST — create one; validated with a human message (lib/pricing-calc)
// Periods only affect NEW quotes; stored bookings are never re-priced.
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { getAdminContext } from '@/lib/admin';
import { todayInTbilisi } from '@/lib/dates';
import { validatePeriodInput } from '@/lib/pricing-calc';
import { listPeriods } from '@/lib/price-periods-admin';

function adminDb() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

const createSchema = z.object({
  label: z.string().max(200),
  start_date: z.string().max(20),
  end_date: z.string().max(20),
  // Accept "30", "+30", "-15" from the input as well as numbers.
  adjust_percent: z.union([z.number(), z.string().trim().regex(/^[+-]?\d+(\.\d+)?$/).transform(Number)]),
  service_id: z.enum(['hotel', 'daycare', 'grooming']).nullable().default(null),
});

export async function GET() {
  if (!(await getAdminContext())) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return NextResponse.json({ periods: await listPeriods() });
}

export async function POST(request: NextRequest) {
  if (!(await getAdminContext())) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Проверьте поля: даты и процент (например -10 или 25)' }, { status: 400 });
  }
  const input = { ...parsed.data, label: parsed.data.label.trim() };

  const existing = await listPeriods();
  const problem = validatePeriodInput(input, existing, todayInTbilisi());
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });

  const { error } = await adminDb().from('price_periods').insert(input);
  if (error) {
    console.error('[ADMIN PERIODS] insert error:', error);
    return NextResponse.json({ error: 'Не удалось сохранить период' }, { status: 500 });
  }
  return NextResponse.json({ periods: await listPeriods() });
}
