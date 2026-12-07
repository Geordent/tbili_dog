// ============================================
// API: closed days (admin only)
// GET  — closed ranges that have not ended yet
// POST — close a range { start_date, end_date, reason }
// Closing never touches existing bookings; the response says how many active
// bookings already sit inside the range so the admin can be warned.
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { getAdminContext } from '@/lib/admin';
import { todayInTbilisi } from '@/lib/dates';
import { validateBlockInput, type BlockedRange } from '@/lib/blocked-dates';

function adminDb() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

async function listUpcoming(): Promise<BlockedRange[]> {
  const { data } = await adminDb()
    .from('blocked_dates')
    .select('id, start_date, end_date, reason, created_at')
    .gte('end_date', todayInTbilisi())
    .order('start_date', { ascending: true });
  return (data as BlockedRange[]) ?? [];
}

const createSchema = z.object({
  start_date: z.string().max(20),
  end_date: z.string().max(20),
  reason: z.string().max(500).default(''),
});

export async function GET() {
  if (!(await getAdminContext())) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return NextResponse.json({ blocked: await listUpcoming() });
}

export async function POST(request: NextRequest) {
  const admin = await getAdminContext();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Проверьте даты' }, { status: 400 });
  const input = { ...parsed.data, reason: parsed.data.reason.trim() };

  const problem = validateBlockInput(input, todayInTbilisi());
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });

  const db = adminDb();
  // Bookings that already sit inside the range (informational, they are kept).
  const { count } = await db
    .from('bookings')
    .select('id', { count: 'exact', head: true })
    .in('status', ['pending', 'confirmed'])
    .lte('start_date', input.end_date)
    .gte('end_date', input.start_date);

  const { error } = await db.from('blocked_dates').insert({ ...input, created_by: admin.profileId });
  if (error) {
    console.error('[ADMIN BLOCKED DATES] insert error:', error);
    return NextResponse.json({ error: 'Не удалось закрыть даты' }, { status: 500 });
  }
  return NextResponse.json({ blocked: await listUpcoming(), existingBookings: count ?? 0 });
}
