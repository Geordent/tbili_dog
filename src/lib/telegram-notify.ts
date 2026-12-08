// ============================================
// Client-facing Telegram notifications (server-only)
// Best-effort: sends a DM to the booking's client when we can resolve their
// Telegram user id (linked profile or matching telegram_threads phone).
// Uses a raw fetch so it works from API routes without pulling in grammY.
// ============================================

import { createClient } from '@supabase/supabase-js';
import { format, parseISO } from 'date-fns';
import { getServiceName, type ServiceType } from '@/config/pricing';
import { toFullPhone } from '@/lib/phone';
import { callTelegram } from '@/lib/bot-token';

// Match the concrete admin-client type used by callers (createClient with
// options) so it accepts their clients and resolves row types (not `never`).
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function refClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}
type Db = ReturnType<typeof refClient>;

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function shortRef(bookingId: string): string {
  return bookingId.slice(0, 8).toUpperCase();
}

function fmtDate(dateStr: string): string {
  try {
    return format(parseISO(dateStr), 'dd.MM.yyyy');
  } catch {
    return dateStr;
  }
}

/** Low-level: send an HTML DM to a Telegram user. Returns true on success. */
export async function sendTelegramDM(chatId: number, text: string): Promise<boolean> {
  const res = await callTelegram('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  });
  if (!res.ok) console.error('[NOTIFY] sendTelegramDM failed:', res.description);
  return res.ok;
}

/**
 * Resolve the client's Telegram user id from a linked profile or a
 * telegram_threads row matching the phone. Returns null if unreachable.
 */
export async function resolveClientTelegramId(
  db: Db,
  profileId: string,
  phone?: string | null
): Promise<number | null> {
  try {
    const { data: profile } = await db
      .from('profiles')
      .select('telegram_user_id, phone')
      .eq('id', profileId)
      .single();

    if (profile?.telegram_user_id) return Number(profile.telegram_user_id);

    const fullPhone = toFullPhone(phone || profile?.phone || '');
    if (fullPhone.length >= 9) {
      // Exact match (not a last-9-digits suffix) so a notification is never
      // delivered to a stranger sharing the same trailing digits.
      const { data: thread } = await db
        .from('telegram_threads')
        .select('telegram_user_id')
        .eq('phone', fullPhone)
        .limit(1)
        .maybeSingle();
      if (thread?.telegram_user_id) return Number(thread.telegram_user_id);
    }
  } catch (e) {
    console.error('[NOTIFY] resolveClientTelegramId failed:', e);
  }
  return null;
}

interface BookingCreatedArgs {
  bookingId: string;
  profileId: string;
  phone: string;
  petName: string;
  serviceType: ServiceType;
  startDate: string;
  endDate: string;
  totalPrice: number;
}

/** Confirm to the client that their request was received. */
export async function notifyClientBookingCreated(db: Db, a: BookingCreatedArgs): Promise<void> {
  const chatId = await resolveClientTelegramId(db, a.profileId, a.phone);
  if (!chatId) return;

  const text =
    `🐕 <b>Заявка принята!</b>\n\n` +
    `Номер: <b>#${shortRef(a.bookingId)}</b>\n` +
    `🐾 Питомец: ${escapeHtml(a.petName)}\n` +
    `🛎 Услуга: ${escapeHtml(getServiceName(a.serviceType))}\n` +
    `📅 Даты: ${fmtDate(a.startDate)} - ${fmtDate(a.endDate)}\n` +
    `💰 Сумма: <b>${a.totalPrice} GEL</b>\n\n` +
    `Мы свяжемся с вами для подтверждения. Спасибо!`;

  await sendTelegramDM(chatId, text);
}

const STATUS_MESSAGES: Record<string, (ref: string, reason: string | null) => string> = {
  confirmed: (ref) =>
    `✅ <b>Бронирование подтверждено!</b>\n\nНомер: <b>#${ref}</b>\n\nЖдём вас! Если планы изменятся, отмените бронь в личном кабинете или напишите нам.`,
  rejected: (ref, reason) =>
    `❌ <b>Заявка отклонена</b>\n\nНомер: <b>#${ref}</b>\n` +
    (reason ? `Причина: ${escapeHtml(reason)}\n` : '') +
    `\nНапишите нам, поможем подобрать другие даты или варианты.`,
  cancelled: (ref, reason) =>
    `🚫 <b>Бронирование отменено</b>\n\nНомер: <b>#${ref}</b>\n` +
    (reason ? `Причина: ${escapeHtml(reason)}\n` : '') +
    `\nЕсли это ошибка, оформите новую бронь на сайте или напишите нам.`,
};

/**
 * Tell the client their booking dates were changed by an admin.
 * Same return contract as notifyClientBookingStatus (false = unreachable).
 */
export async function notifyClientBookingDates(
  db: Db,
  bookingId: string,
  oldDates: { start: string; end: string },
  newDates: { start: string; end: string }
): Promise<boolean> {
  try {
    const { data: booking } = await db
      .from('bookings')
      .select('id, user_id, status')
      .eq('id', bookingId)
      .single();
    if (!booking?.user_id) return false;

    const chatId = await resolveClientTelegramId(db, booking.user_id as string);
    if (!chatId) return false;

    const statusLine =
      booking.status === 'confirmed' ? 'Бронь остаётся подтверждённой.' : 'Заявка ждёт подтверждения.';
    const text =
      `📅 <b>Даты брони изменены</b>\n\n` +
      `Номер: <b>#${shortRef(bookingId)}</b>\n` +
      `Было: ${fmtDate(oldDates.start)} — ${fmtDate(oldDates.end)}\n` +
      `Стало: <b>${fmtDate(newDates.start)} — ${fmtDate(newDates.end)}</b>\n\n` +
      `${statusLine} Если даты не подходят, напишите нам.`;
    return await sendTelegramDM(chatId, text);
  } catch (e) {
    console.error('[NOTIFY] notifyClientBookingDates failed:', e);
    return false;
  }
}

/**
 * Notify the client about a booking status change.
 * Returns true if a Telegram message was delivered, false if the client could
 * not be reached (no linked Telegram / send failed), null for statuses without
 * a message. Callers use `false` to tell the admin to contact the client.
 */
export async function notifyClientBookingStatus(
  db: Db,
  bookingId: string,
  status: string,
  reason: string | null = null
): Promise<boolean | null> {
  const buildMessage = STATUS_MESSAGES[status];
  if (!buildMessage) return null;

  try {
    const { data: booking } = await db
      .from('bookings')
      .select('id, user_id')
      .eq('id', bookingId)
      .single();
    if (!booking?.user_id) return false;

    const chatId = await resolveClientTelegramId(db, booking.user_id as string);
    if (!chatId) return false;

    return await sendTelegramDM(chatId, buildMessage(shortRef(bookingId), reason));
  } catch (e) {
    console.error('[NOTIFY] notifyClientBookingStatus failed:', e);
    return false;
  }
}
