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
import { formatSlots, formatHours } from '@/lib/visit-slots';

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
  /** All services of the order (serviceType is the first one). */
  serviceTypes?: ServiceType[];
  /** Home visits: visit times and hours per day. */
  visitSlots?: { start: string; end: string }[] | null;
  hoursPerDay?: number | null;
  startDate: string;
  endDate: string;
  totalPrice: number;
}

/** "🏠 Визиты: 09:00-11:00, 17:00-19:00 (4 ч в день)" + newline, or ''. */
export function visitsLine(slots: { start: string; end: string }[] | null | undefined, hoursPerDay: number | null | undefined): string {
  if (!slots || slots.length === 0) return '';
  const hours = hoursPerDay ? ` (${formatHours(Number(hoursPerDay))} ч в день)` : '';
  return `🏠 Визиты: ${escapeHtml(formatSlots(slots))}${hours}\n`;
}

/** Confirm to the client that their request was received. */
export async function notifyClientBookingCreated(db: Db, a: BookingCreatedArgs): Promise<void> {
  const chatId = await resolveClientTelegramId(db, a.profileId, a.phone);
  if (!chatId) return;

  const text =
    `🐕 <b>Заявка принята!</b>\n\n` +
    `Номер: <b>#${shortRef(a.bookingId)}</b>\n` +
    `🐾 Питомец: ${escapeHtml(a.petName)}\n` +
    `🛎 Услуга: ${escapeHtml((a.serviceTypes?.length ? a.serviceTypes : [a.serviceType]).map(getServiceName).join(', '))}\n` +
    `📅 Даты: ${fmtDate(a.startDate)} - ${fmtDate(a.endDate)}\n` +
    visitsLine(a.visitSlots, a.hoursPerDay) +
    `💰 Сумма: <b>${a.totalPrice} GEL</b>\n\n` +
    `Мы свяжемся с вами для подтверждения. Спасибо!`;

  await sendTelegramDM(chatId, text);
}

/** The admins' forum group (same env as the bot), or null if not set. */
function adminGroupId(): number | null {
  const n = parseInt((process.env.TELEGRAM_ADMIN_GROUP_ID || '').trim(), 10);
  return Number.isFinite(n) ? n : null;
}

/**
 * The client's personal topic in the admin forum group: by profile, then by
 * the profile's phone. null when the client never wrote to the bot.
 */
export async function findClientThreadId(db: Db, profileId: string): Promise<number | null> {
  const { data: byProfile } = await db
    .from('telegram_threads')
    .select('thread_id')
    .eq('profile_id', profileId)
    .limit(1)
    .maybeSingle();
  if (byProfile?.thread_id) return Number(byProfile.thread_id);

  const { data: profile } = await db.from('profiles').select('phone').eq('id', profileId).maybeSingle();
  const fullPhone = toFullPhone((profile?.phone as string | null) || '');
  if (fullPhone.length < 9) return null;
  const { data: byPhone } = await db
    .from('telegram_threads')
    .select('thread_id')
    .eq('phone', fullPhone)
    .limit(1)
    .maybeSingle();
  return byPhone?.thread_id ? Number(byPhone.thread_id) : null;
}

/**
 * Put a copy of what the bot sent (or tried to send) to the client into the
 * client's topic, so the whole history with the client is in one place.
 * Best-effort: never throws, does nothing without a topic.
 */
export async function mirrorToClientTopic(
  db: Db,
  profileId: string,
  clientText: string,
  delivered: boolean
): Promise<boolean> {
  try {
    const group = adminGroupId();
    if (!group) return false;
    const thread = await findClientThreadId(db, profileId);
    if (!thread) return false;
    const head = delivered
      ? '📤 <b>Клиенту отправлено:</b>'
      : '⚠️ <b>Клиенту НЕ доставлено</b> (нет связи с ним в Telegram). Текст:';
    const res = await callTelegram('sendMessage', {
      chat_id: group,
      message_thread_id: thread,
      text: `${head}\n\n${clientText}`,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      disable_notification: true,
    });
    if (!res.ok) console.error('[NOTIFY] mirrorToClientTopic failed:', res.description);
    return res.ok;
  } catch (e) {
    console.error('[NOTIFY] mirrorToClientTopic failed:', e);
    return false;
  }
}

const STATUS_MESSAGES: Record<string, (ref: string, reason: string | null, details: string) => string> = {
  confirmed: (ref, _reason, details) =>
    `✅ <b>Бронирование подтверждено!</b>\n\nНомер: <b>#${ref}</b>\n${details}\nЖдём вас! Если планы изменятся, отмените бронь в личном кабинете или напишите нам.`,
  rejected: (ref, reason, details) =>
    `❌ <b>Заявка отклонена</b>\n\nНомер: <b>#${ref}</b>\n${details}` +
    (reason ? `Причина: ${escapeHtml(reason)}\n` : '') +
    `\nНапишите нам, поможем подобрать другие даты или варианты.`,
  cancelled: (ref, reason, details) =>
    `🚫 <b>Бронирование отменено</b>\n\nНомер: <b>#${ref}</b>\n${details}` +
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

    const statusLine =
      booking.status === 'confirmed' ? 'Бронь остаётся подтверждённой.' : 'Заявка ждёт подтверждения.';
    const text =
      `📅 <b>Даты брони изменены</b>\n\n` +
      `Номер: <b>#${shortRef(bookingId)}</b>\n` +
      `Было: ${fmtDate(oldDates.start)} - ${fmtDate(oldDates.end)}\n` +
      `Стало: <b>${fmtDate(newDates.start)} - ${fmtDate(newDates.end)}</b>\n\n` +
      `${statusLine} Если даты не подходят, напишите нам.`;
    const chatId = await resolveClientTelegramId(db, booking.user_id as string);
    const delivered = chatId ? await sendTelegramDM(chatId, text) : false;
    await mirrorToClientTopic(db, booking.user_id as string, text, delivered);
    return delivered;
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
      .select('id, user_id, start_date, end_date, visit_slots, hours_per_day')
      .eq('id', bookingId)
      .single();
    if (!booking?.user_id) return false;

    const details =
      (booking.start_date ? `📅 Даты: ${fmtDate(booking.start_date as string)} - ${fmtDate(booking.end_date as string)}\n` : '') +
      visitsLine(booking.visit_slots as { start: string; end: string }[] | null, booking.hours_per_day as number | null);
    const text = buildMessage(shortRef(bookingId), reason, details);
    const chatId = await resolveClientTelegramId(db, booking.user_id as string);
    const delivered = chatId ? await sendTelegramDM(chatId, text) : false;
    // Copy into the client's topic in the admin group (history in one place).
    await mirrorToClientTopic(db, booking.user_id as string, text, delivered);
    return delivered;
  } catch (e) {
    console.error('[NOTIFY] notifyClientBookingStatus failed:', e);
    return false;
  }
}

/**
 * The admin notification of this booking (with ✅ / ❌ / 📞 buttons) is no
 * longer actionable, e.g. the client cancelled on the site or an admin
 * changed the status in /admin. Remove its buttons and reply under it with
 * what happened, so nobody presses a dead button. Best-effort, never throws.
 */
export async function retireBookingButtons(db: Db, bookingId: string, note: string): Promise<void> {
  try {
    const group = adminGroupId();
    if (!group) return;
    const { data } = await db.from('bookings').select('telegram_message_id').eq('id', bookingId).maybeSingle();
    const messageId = Number(data?.telegram_message_id);
    if (!messageId) return;
    await callTelegram('editMessageReplyMarkup', {
      chat_id: group,
      message_id: messageId,
      reply_markup: { inline_keyboard: [] },
    });
    const res = await callTelegram('sendMessage', {
      chat_id: group,
      text: note,
      reply_parameters: { message_id: messageId, allow_sending_without_reply: true },
      disable_notification: true,
    });
    if (!res.ok) console.error('[NOTIFY] retireBookingButtons reply failed:', res.description);
  } catch (e) {
    console.error('[NOTIFY] retireBookingButtons failed:', e);
  }
}
