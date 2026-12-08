// Telegram bot: booking status transitions from buttons. Moved out of the route as is.
import { getSupabaseAdmin } from './shared';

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
      reason: 'not_found' | 'wrong_status' | 'no_spots' | 'closed' | 'error';
      currentStatus?: string;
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
 * When the client could not be notified in Telegram, return a line for the
 * admin with the phone to call. '' when the message was delivered.
 */
export async function notDeliveredNote(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  bookingId: string,
  delivered: boolean | null
): Promise<string> {
  if (delivered !== false) return '';
  const { data } = await supabase
    .from('bookings')
    .select('profiles:user_id (phone, telegram_username)')
    .eq('id', bookingId)
    .maybeSingle();
  const p = (data?.profiles ?? null) as unknown as { phone: string | null; telegram_username: string | null } | null;
  const contact = [p?.phone, p?.telegram_username ? `@${p.telegram_username.replace(/^@/, '')}` : null]
    .filter(Boolean)
    .join(', ');
  return `\n\n⚠️ Клиент НЕ получил уведомление (Telegram не привязан). Свяжитесь сами${contact ? `: ${contact}` : ''}`;
}

export async function replyTransitionFailure(
  ctx: {
    reply: (text: string, other?: { message_thread_id?: number }) => Promise<unknown>;
    callbackQuery: { message?: { message_thread_id?: number } };
  },
  result: Extract<TransitionResult, { ok: false }>,
  verb: string
): Promise<void> {
  const threadId = ctx.callbackQuery.message?.message_thread_id;
  let text: string;
  if (result.reason === 'not_found') {
    text = '❌ Заказ не найден';
  } else if (result.reason === 'wrong_status') {
    const label = STATUS_LABELS_RU[result.currentStatus ?? ''] ?? result.currentStatus ?? '?';
    text = `⚠️ Нельзя ${verb}: бронь уже «${label}». Обновите список броней.`;
  } else if (result.reason === 'no_spots') {
    text = `⚠️ Нельзя ${verb}: на эти даты уже нет свободных мест. Заявка осталась в ожидании, согласуйте с клиентом другие даты.`;
  } else if (result.reason === 'closed') {
    text = `⚠️ Нельзя ${verb}: на эти даты приём закрыт. Откройте даты в /admin/bookings или согласуйте с клиентом другие.`;
  } else {
    text = '❌ Ошибка базы данных, попробуйте ещё раз';
  }
  await ctx.reply(text, { message_thread_id: threadId });
}
