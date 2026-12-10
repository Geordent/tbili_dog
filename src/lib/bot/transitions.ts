// Telegram bot: booking status transitions from buttons. Moved out of the route as is.
import { format, parseISO } from 'date-fns';
import { closedDaysOf, compactDays, fullDaysOf } from '@/lib/full-days';
import { visitBusyReason } from '@/lib/booking-db-error';
import { toFullPhone } from '@/lib/phone';
import { ADMIN_GROUP_ID, getSupabaseAdmin } from './shared';

// ============================================
// BOOKING STATUS TRANSITIONS FROM TELEGRAM BUTTONS
// ============================================

export const STATUS_LABELS_RU: Record<string, string> = {
  pending: 'ожидает',
  confirmed: 'подтверждена',
  rejected: 'отклонена',
  cancelled: 'отменена',
  completed: 'завершена',
};

export type TransitionResult =
  | { ok: true }
  | {
      ok: false;
      reason: 'not_found' | 'wrong_status' | 'no_spots' | 'closed' | 'visit_busy' | 'error';
      currentStatus?: string;
      /** For visit_busy: the DB reason (which day and time the sitter is busy). */
      detail?: string;
    };

/**
 * Atomically move a booking to `to` only while it is in one of `allowedFrom`.
 * The status is re-asserted in the UPDATE's WHERE (compare-and-swap), so a
 * stale button or a concurrent client cancel can never overwrite a newer state.
 */
export async function transitionBookingStatus(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  bookingId: string,
  allowedFrom: string[],
  to: 'confirmed' | 'rejected' | 'cancelled',
  reason: string | null = null
): Promise<TransitionResult> {
  const { data: updated, error } = await supabase
    .from('bookings')
    // status_reason is shown to the client; cleared when confirming.
    .update({ status: to, status_reason: to === 'confirmed' ? null : reason })
    .eq('id', bookingId)
    .in('status', allowedFrom)
    .select('id');

  if (error) {
    console.error('[CALLBACK] status transition failed:', error);
    // Confirming re-checks capacity in the DB (migration 024): a request does
    // not hold a place, so the days may have filled up or been closed since.
    const msg = (error.message || '').toLowerCase();
    const busy = visitBusyReason(error.message, true);
    if (busy) return { ok: false, reason: 'visit_busy', detail: busy };
    if (msg.includes('закрыт')) return { ok: false, reason: 'closed' };
    if (msg.includes('not available') || msg.includes('заняты')) return { ok: false, reason: 'no_spots' };
    return { ok: false, reason: 'error' };
  }
  if (updated && updated.length > 0) return { ok: true };

  // Zero rows: either no such booking, or it is no longer in an allowed state.
  const { data: current } = await supabase
    .from('bookings')
    .select('status')
    .eq('id', bookingId)
    .maybeSingle();
  if (!current) return { ok: false, reason: 'not_found' };
  return { ok: false, reason: 'wrong_status', currentStatus: current.status as string };
}

/**
 * Link to the client's personal topic in the forum group, or null when the
 * client never wrote to the bot. Looked up by profile, then by phone (a
 * person who wrote to the bot and shared the number is linked by phone only).
 */
export async function clientTopicUrl(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  profileId: string | null,
  phone: string | null | undefined
): Promise<string | null> {
  const groupPart = String(ADMIN_GROUP_ID).replace(/^-100/, '');
  if (!groupPart || groupPart === 'NaN') return null;
  let threadId: number | null = null;
  if (profileId) {
    const { data } = await supabase
      .from('telegram_threads')
      .select('thread_id')
      .eq('profile_id', profileId)
      .limit(1)
      .maybeSingle();
    threadId = (data?.thread_id as number | undefined) ?? null;
  }
  const fullPhone = toFullPhone(phone || '');
  if (!threadId && fullPhone.length >= 9) {
    const { data } = await supabase
      .from('telegram_threads')
      .select('thread_id')
      .eq('phone', fullPhone)
      .limit(1)
      .maybeSingle();
    threadId = (data?.thread_id as number | undefined) ?? null;
  }
  return threadId ? `https://t.me/c/${groupPart}/${threadId}` : null;
}

/**
 * When the client could not be notified in Telegram, return a line for the
 * admin with the phone to call and the client's topic. '' when delivered.
 */
export async function notDeliveredNote(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  bookingId: string,
  delivered: boolean | null
): Promise<string> {
  if (delivered !== false) return '';
  const { data } = await supabase
    .from('bookings')
    .select('user_id, profiles:user_id (phone, telegram_username)')
    .eq('id', bookingId)
    .maybeSingle();
  const p = (data?.profiles ?? null) as unknown as { phone: string | null; telegram_username: string | null } | null;
  const contact = [p?.phone, p?.telegram_username ? `@${p.telegram_username.replace(/^@/, '')}` : null]
    .filter(Boolean)
    .join(', ');
  const topic = await clientTopicUrl(supabase, (data?.user_id as string | undefined) ?? null, p?.phone).catch(() => null);
  return (
    `\n\n⚠️ Клиент НЕ получил уведомление (Telegram не привязан). Свяжитесь сами${contact ? `: ${contact}` : ''}` +
    (topic ? `\nТопик клиента: ${topic}` : '')
  );
}

function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function ddmm(d: string): string {
  try {
    return format(parseISO(d), 'dd.MM.yyyy');
  } catch {
    return d;
  }
}

/**
 * "Which request and how to reach the client" block (HTML): reference,
 * client, dog, dates, tappable phone, Telegram username and a link to the
 * client's topic in the forum group. Several requests can fail at once, so
 * the bare "no places" text was not enough to know whom to call.
 */
export async function bookingContactBlock(
  bookingId: string
): Promise<{ html: string; start: string; end: string; hasTopic: boolean } | null> {
  try {
    const supabase = getSupabaseAdmin();
    const { data: b } = await supabase
      .from('bookings')
      .select('id, start_date, end_date, user_id, profiles:user_id (full_name, phone, telegram_username), pets:pet_id (name)')
      .eq('id', bookingId)
      .maybeSingle();
    if (!b) return null;
    const p = b.profiles as unknown as { full_name?: string; phone?: string; telegram_username?: string } | null;
    const pet = b.pets as unknown as { name?: string } | null;
    const lines = [
      `<b>#${bookingId.slice(0, 8).toUpperCase()}</b> · ${esc(p?.full_name || 'Клиент')}`,
      `🐾 ${esc(pet?.name || 'питомец')} · 📅 ${ddmm(b.start_date as string)} - ${ddmm(b.end_date as string)}`,
    ];
    const contacts: string[] = [];
    if (p?.phone) contacts.push(`📱 <a href="tel:${esc(p.phone.replace(/\s/g, ''))}">${esc(p.phone)}</a>`);
    const tg = (p?.telegram_username || '').replace(/^@/, '');
    if (tg) contacts.push(`✈️ <a href="https://t.me/${esc(tg)}">@${esc(tg)}</a>`);
    const topic = await clientTopicUrl(supabase, b.user_id as string, p?.phone);
    if (topic) contacts.push(`💬 <a href="${topic}">топик клиента</a>`);
    lines.push(contacts.length ? contacts.join(' · ') : 'Контактов нет, кроме заявки');
    return { html: lines.join('\n'), start: b.start_date as string, end: b.end_date as string, hasTopic: !!topic };
  } catch (e) {
    console.error('[CALLBACK] contact block failed:', e);
    return null;
  }
}

export async function replyTransitionFailure(
  ctx: {
    reply: (
      text: string,
      other?: { message_thread_id?: number; parse_mode?: 'HTML'; link_preview_options?: { is_disabled: boolean } }
    ) => Promise<unknown>;
    callbackQuery: { message?: { message_thread_id?: number } };
  },
  result: Extract<TransitionResult, { ok: false }>,
  verb: string,
  bookingId?: string
): Promise<void> {
  const threadId = ctx.callbackQuery.message?.message_thread_id;
  if (result.reason === 'not_found') {
    await ctx.reply('❌ Заказ не найден', { message_thread_id: threadId });
    return;
  }
  if (result.reason === 'error') {
    await ctx.reply('❌ Ошибка базы данных, попробуйте ещё раз', { message_thread_id: threadId });
    return;
  }

  const info = bookingId ? await bookingContactBlock(bookingId) : null;
  let head: string;
  let advice = '';
  if (result.reason === 'wrong_status') {
    const label = STATUS_LABELS_RU[result.currentStatus ?? ''] ?? result.currentStatus ?? '?';
    head = `⚠️ Нельзя ${verb}: бронь уже «${esc(label)}». Обновите список броней.`;
  } else if (result.reason === 'visit_busy') {
    head = `⚠️ Нельзя ${verb}: ${esc(result.detail ?? 'ситтер в это время занят')}.`;
    advice = 'Заявка осталась в ожидании. Свяжитесь с клиентом и предложите другое время или отклоните заявку.';
  } else if (result.reason === 'no_spots') {
    const full = info ? await fullDaysOf(getSupabaseAdmin(), info.start, info.end) : [];
    head = `⚠️ Нельзя ${verb}: на эти даты уже нет свободных мест` + (full.length ? ` (заняты ${compactDays(full)})` : '') + '.';
    advice = 'Заявка осталась в ожидании. Свяжитесь с клиентом и предложите другие даты или отклоните заявку.';
  } else {
    const closed = info ? await closedDaysOf(getSupabaseAdmin(), info.start, info.end) : [];
    head = `⚠️ Нельзя ${verb}: на эти даты приём закрыт` + (closed.length ? ` (${compactDays(closed)})` : '') + '.';
    advice = 'Откройте даты в /admin/bookings или свяжитесь с клиентом и предложите другие.';
  }
  const text = [head, info?.html, advice].filter(Boolean).join('\n\n');
  await ctx.reply(text, { message_thread_id: threadId, parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
}
