// ============================================
// API: Cancel own booking (client self-service)
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createSupabaseServer } from '@/lib/supabase/server';

function getAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

/** Notify admins that a client cancelled (best-effort). */
async function notifyAdminCancellation(bookingRef: string, clientName: string) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_ADMIN_GROUP_ID || process.env.TELEGRAM_ADMIN_CHAT_ID;
  if (!token || !chatId) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: `🚫 Клиент отменил бронь #${bookingRef}\n👤 ${clientName}`,
      }),
    });
  } catch (e) {
    console.error('[CANCEL] admin notify failed:', e);
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = await createSupabaseServer();

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const admin = getAdminClient();

    // Resolve the caller's profile
    const { data: profile } = await admin
      .from('profiles')
      .select('id, full_name')
      .eq('auth_user_id', user.id)
      .single();

    if (!profile) {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
    }

    // Fetch the booking and verify ownership
    const { data: booking } = await admin
      .from('bookings')
      .select('id, status, start_date, user_id')
      .eq('id', id)
      .eq('user_id', profile.id)
      .single();

    if (!booking) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
    }

    // Only future, still-active bookings can be cancelled
    if (!['pending', 'confirmed'].includes(booking.status)) {
      return NextResponse.json(
        { error: 'Эту бронь нельзя отменить' },
        { status: 409 }
      );
    }

    const today = new Date().toISOString().slice(0, 10);
    if (booking.start_date <= today) {
      return NextResponse.json(
        { error: 'Бронь уже началась — отмена возможна только через поддержку' },
        { status: 409 }
      );
    }

    const { error: updateError } = await admin
      .from('bookings')
      .update({ status: 'cancelled' })
      .eq('id', booking.id);

    if (updateError) {
      console.error('[CANCEL] update error:', updateError);
      return NextResponse.json({ error: 'Failed to cancel booking' }, { status: 500 });
    }

    await notifyAdminCancellation(
      booking.id.slice(0, 8).toUpperCase(),
      profile.full_name || 'Клиент'
    );

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[CANCEL] error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
