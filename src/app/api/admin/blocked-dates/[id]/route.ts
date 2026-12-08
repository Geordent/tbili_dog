// ============================================
// API: reopen closed days (admin only)
// DELETE — remove one closed range. Always safe: it only frees days.
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getAdminContext } from '@/lib/admin';

const UUID = /^[0-9a-f-]{36}$/i;

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getAdminContext())) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'Период не найден' }, { status: 404 });

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
  const { error } = await db.from('blocked_dates').delete().eq('id', id);
  if (error) {
    console.error('[ADMIN BLOCKED DATES] delete error:', error);
    return NextResponse.json({ error: 'Не удалось открыть даты' }, { status: 500 });
  }
  return NextResponse.json({ success: true });
}
