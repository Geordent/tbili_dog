// ============================================
// API: Cancel own booking (client self-service)
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createSupabaseServer } from '@/lib/supabase/server';
import { todayInTbilisi } from '@/lib/dates';
import { callTelegram } from '@/lib/bot-token';
import { retireBookingButtons } from '@/lib/telegram-notify';

function getAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

/** Notify admins that a client cancelled (best-effort). */
async function notifyAdminCancellation(bookingRef: string, clientName: string) {
  const chatId = process.env.TELEGRAM_ADMIN_GROUP_ID || process.env.TELEGRAM_ADMIN_CHAT_ID;
  if (!chatId) return;
  const res = await callTelegram('sendMessage', {
    chat_id: chatId,
    text: `🚫 Клиент отменил бронь #${bookingRef}\n👤 ${clientName}`,
  });
  if (!res.ok) console.error('[CANCEL] admin notify failed:', res.description);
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

    // Business day in Tbilisi (UTC+4): between 00:00 and 04:00 local time the
    // UTC date is still "yesterday" and a same-day cancel slipped through.
    const today = todayInTbilisi();
    if (booking.start_date <= today) {
      return NextResponse.json(
        { error: 'Бронь уже началась, отмена возможна только через поддержку' },
        { status: 409 }
      );
    }

    // Compare-and-swap: only cancel while the booking is still pending/confirmed.
    // The status was read above, but an admin could mark it completed in the
    // meantime; re-asserting the allowed statuses in the WHERE makes the cancel
    // atomic, so a user can't revert a just-completed booking. Zero rows ⇒ the
    // state changed under us.
    const { data: cancelled, error: updateError } = await admin
      .from('bookings')
      .update({ status: 'cancelled' })
      .eq('id', booking.id)
      .in('status', ['pending', 'confirmed'])
      .select('id');

    if (updateError) {
      console.error('[CANCEL] update error:', updateError);
      return NextResponse.json({ error: 'Failed to cancel booking' }, { status: 500 });
    }
    if (!cancelled || cancelled.length === 0) {
      return NextResponse.json(
        { error: 'Статус брони изменился. Обновите страницу' },
        { status: 409 }
      );
    }

    await notifyAdminCancellation(
      booking.id.slice(0, 8).toUpperCase(),
      profile.full_name || 'Клиент'
    );
    // The request card in the group keeps its buttons otherwise; pressing
    // them later looked like the bot froze.
    await retireBookingButtons(admin, booking.id, '🚫 Клиент отменил эту заявку на сайте. Кнопки больше не нужны.');

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[CANCEL] error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
