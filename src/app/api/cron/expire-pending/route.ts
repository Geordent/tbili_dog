// ============================================
// Cron: expire stale pending bookings
// ============================================
// Scheduled (Vercel Cron) replacement for the old opportunistic call that ran
// from the public availability endpoint. Closes pending requests whose start
// day has already passed via the expire_stale_pending_bookings() RPC (since
// migration 024 there is no 48h rule: a request does not hold a place).
// Protected by CRON_SECRET so only the scheduler can run this state-changing job.
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { alertAdmin } from '@/lib/alert';

function getAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

export async function GET(request: NextRequest) {
  // Vercel Cron sends `Authorization: Bearer <CRON_SECRET>` when CRON_SECRET is
  // configured. Reject anything else so this endpoint is not publicly callable.
  const secret = process.env.CRON_SECRET;
  const auth = request.headers.get('authorization');
  if (!secret || auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { data, error } = await getAdminClient().rpc('expire_stale_pending_bookings');
  if (error) {
    await alertAdmin('cron/expire-pending', error);
    return NextResponse.json(
      { error: 'Failed to expire pending bookings' },
      { status: 500 }
    );
  }

  return NextResponse.json({ expired: data ?? 0 });
}
