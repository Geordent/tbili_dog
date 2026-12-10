// ============================================
// API: Admin single booking — edit / change status / cancel
// Admin-only. Completed bookings are read-only.
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { visitBusyReason } from '@/lib/booking-db-error';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { getAdminContext } from '@/lib/admin';
import { todayInTbilisi } from '@/lib/dates';
import { validateStayRange, STAY_DATE_MESSAGES } from '@/lib/booking-dates';
import { notifyClientBookingDates, notifyClientBookingStatus, retireBookingButtons } from '@/lib/telegram-notify';
import { reportWaitingOnFullDays } from '@/lib/full-days';
import { MAX_STATUS_REASON } from '@/lib/booking-reasons';

function adminDb() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

const patchSchema = z.object({
  status: z.enum(['pending', 'confirmed', 'rejected', 'cancelled', 'completed']).optional(),
  startDate: z.string().regex(DATE).optional(),
  endDate: z.string().regex(DATE).optional(),
  serviceType: z.enum(['hotel', 'daycare', 'grooming']).optional(),
  totalPrice: z.union([z.number(), z.string()]).optional(),
  notes: z.string().max(2000).optional(),
  // Shown to the client with a rejection / cancellation (optional).
  reason: z.string().trim().max(MAX_STATUS_REASON).optional(),
});

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const admin = await getAdminContext();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  const parsed = patchSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: 'Некорректные данные' }, { status: 400 });
  }
  const p = parsed.data;

  const db = adminDb();
  const { data: current } = await db
    .from('bookings')
    .select('id, status, start_date, end_date')
    .eq('id', id)
    .single();
  if (!current) {
    return NextResponse.json({ error: 'Бронь не найдена' }, { status: 404 });
  }
  if (current.status === 'completed') {
    return NextResponse.json({ error: 'Завершённую бронь нельзя изменять' }, { status: 409 });
  }

  // Block back-dating: reject a NEW past start date. Re-submitting the booking's
  // existing (possibly past) start is allowed, so editing an ongoing stay works.
  const today = todayInTbilisi();
  if (p.startDate && p.startDate !== current.start_date && p.startDate < today) {
    return NextResponse.json(
      { error: 'Нельзя перенести бронь на прошедшую дату' },
      { status: 400 }
    );
  }
  const effectiveStart = p.startDate ?? (current.start_date as string);
  if (p.endDate && p.endDate < effectiveStart) {
    return NextResponse.json({ error: 'Дата выезда раньше заезда' }, { status: 400 });
  }
  // Real calendar dates + bounded stay length when either date is being edited
  // (the past-start rule above is intentionally not applied to ongoing stays).
  if (p.startDate || p.endDate) {
    const rangeError = validateStayRange(
      effectiveStart,
      p.endDate ?? (current.end_date as string)
    );
    if (rangeError) {
      return NextResponse.json({ error: STAY_DATE_MESSAGES[rangeError] }, { status: 400 });
    }
  }

  const update: Record<string, unknown> = {};
  if (p.status !== undefined) {
    update.status = p.status;
    update.status_reason =
      p.status === 'rejected' || p.status === 'cancelled' ? p.reason || null : null;
  }
  if (p.startDate !== undefined) update.start_date = p.startDate;
  if (p.endDate !== undefined) update.end_date = p.endDate;
  if (p.serviceType !== undefined) {
    update.service_type = p.serviceType;
    update.service_types = [p.serviceType];
  }
  if (p.totalPrice !== undefined && p.totalPrice !== '') {
    const n = Number(p.totalPrice);
    if (Number.isFinite(n)) update.total_price = n;
  }
  if (p.notes !== undefined) update.notes = p.notes || null;

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: 'Нет изменений' }, { status: 400 });
  }

  // Freeze past bookings: once the stay has ended (end_date in the past) the
  // record is historical — only the note may be edited, everything else
  // (dates / price / service / status / cancel) is locked.
  if ((current.end_date as string) < today) {
    const onlyNote = Object.keys(update).every((k) => k === 'notes');
    if (!onlyNote) {
      return NextResponse.json(
        { error: 'Прошедший заказ: можно изменить только заметку' },
        { status: 409 }
      );
    }
  }

  // Compare-and-swap: only touch the row while it is still NOT completed. The
  // `completed` guard above reads the status, but it could flip between that
  // read and this write (e.g. another admin marks it completed); re-asserting
  // it in the WHERE makes the transition atomic. Zero rows affected ⇒ the state
  // changed under us ⇒ ask the caller to retry.
  const { data: updated, error } = await db
    .from('bookings')
    .update(update)
    .eq('id', id)
    .neq('status', 'completed')
    .select('id');
  if (error) {
    const msg = (error.message || '').toLowerCase();
    const busy = visitBusyReason(error.message, true);
    const closed = msg.includes('закрыт');
    const noSpots = closed || msg.includes('not available') || msg.includes('заняты');
    console.error('[ADMIN BOOKING] update error:', error);
    return NextResponse.json(
      {
        error: busy
          ? (p.status === 'confirmed' ? 'Нельзя подтвердить. ' : '') + busy
          : closed
          ? 'На эти даты приём закрыт. Сначала откройте даты в календаре.'
          : noSpots
            ? p.status === 'confirmed'
              ? 'Нельзя подтвердить: на эти даты уже нет свободных мест. Согласуйте с клиентом другие даты.'
              : 'На эти даты нет свободных мест'
            : 'Не удалось сохранить',
      },
      { status: noSpots ? 409 : 500 }
    );
  }
  if (!updated || updated.length === 0) {
    return NextResponse.json(
      { error: 'Бронь была изменена в другом окне. Обновите страницу' },
      { status: 409 }
    );
  }

  // Notify the client on confirm/reject/cancel (best-effort; guests have no link).
  // null = no message for this change; false = the client could not be
  // reached in Telegram, so the admin UI tells the admin to contact them.
  let clientNotified: boolean | null = null;
  if (p.status === 'confirmed' || p.status === 'rejected' || p.status === 'cancelled') {
    try {
      clientNotified = await notifyClientBookingStatus(db, id, p.status, p.reason || null);
    } catch (e) {
      console.error('[ADMIN BOOKING] client notify failed:', e);
      clientNotified = false;
    }
    // Decided on the site: the request card in the group must not keep live
    // buttons (confirm stays possible only while it is pending).
    if (p.status !== current.status) {
      const what = { confirmed: '✅ Подтверждено', rejected: '❌ Отклонено', cancelled: '🚫 Отменено' }[p.status];
      await retireBookingButtons(db, id, `${what} администратором на сайте (/admin/bookings).` + (p.reason ? ` Причина: ${p.reason}` : ''));
    }
  }

  // New dates on a live booking: tell the client (status messages above do
  // not mention dates). Skipped when the same edit cancels / rejects it.
  const newStart = p.startDate ?? (current.start_date as string);
  const newEnd = p.endDate ?? (current.end_date as string);
  const datesChanged = newStart !== current.start_date || newEnd !== current.end_date;
  const finalStatus = p.status ?? (current.status as string);
  if (datesChanged && (finalStatus === 'pending' || finalStatus === 'confirmed')) {
    const delivered = await notifyClientBookingDates(
      db,
      id,
      { start: current.start_date as string, end: current.end_date as string },
      { start: newStart, end: newEnd }
    );
    clientNotified = clientNotified === false ? false : delivered;
  }

  // Confirmed now (or moved while confirmed): requests still waiting on days
  // that just became full -> hint in the admin chat + count for the UI.
  const waitingOnFullDays =
    finalStatus === 'confirmed' && (p.status === 'confirmed' || datesChanged)
      ? await reportWaitingOnFullDays(db, id)
      : 0;

  return NextResponse.json({ success: true, clientNotified, waitingOnFullDays });
}
