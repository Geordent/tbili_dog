// Telegram bot: buttons on new-booking notifications (confirm, reject, contact).
// Moved out of the callback router in src/app/api/telegram/forum/route.ts as is
// (return true = handled; bot.api is the same object as ctx.api).
import { notifyClientBookingStatus } from '@/lib/telegram-notify';
import { REJECT_REASON_BUTTONS, reasonFromCode } from '@/lib/booking-reasons';
import { reportWaitingOnFullDays } from '@/lib/full-days';
import type { Context, Filter } from 'grammy';
import { getSupabaseAdmin } from './shared';
import {
  transitionBookingStatus,
  notDeliveredNote,
  replyTransitionFailure,
  bookingContactBlock,
  STATUS_LABELS_RU,
} from './transitions';

export type CallbackCtx = Filter<Context, 'callback_query:data'>;

/**
 * A button on a request that is already decided (e.g. the client cancelled it
 * on the site): say so in a popup, remove the buttons and mark the message.
 * Before, the bot first answered "⏳ Подтверждаем..." and the reply got lost,
 * so the button looked frozen.
 */
async function retireStale(ctx: CallbackCtx, status: string | undefined): Promise<void> {
  const label = STATUS_LABELS_RU[status ?? ''] ?? status ?? 'изменена';
  await ctx
    .answerCallbackQuery({ text: `⚠️ Заявка уже неактуальна: бронь ${label}.`, show_alert: true })
    .catch(() => {});
  const original = ctx.callbackQuery.message?.text;
  try {
    if (original) {
      await ctx.editMessageText(`${original}\n\n⚠️ НЕАКТУАЛЬНО: бронь ${label}`, {
        reply_markup: { inline_keyboard: [] },
      });
    } else {
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } });
    }
  } catch {
    // message too old / already edited: the popup above is enough
  }
}

export async function handleBookingCallback(ctx: CallbackCtx, data: string): Promise<boolean> {
  const supabase = getSupabaseAdmin();
    // ========================================
    // BOOKING NOTIFICATIONS: Confirm
    // ========================================
    if (data.startsWith('confirm_')) {
      const bookingId = data.replace('confirm_', '');
      console.log(`[CALLBACK] Confirm booking notification: ${bookingId}`);

      // Compare-and-swap: only a still-pending booking may be confirmed. Without
      // this guard a stale "Confirm" button resurrected bookings the client had
      // already cancelled (and told the client they were confirmed).
      const confirmed = await transitionBookingStatus(supabase, bookingId, ['pending'], 'confirmed');
      if (!confirmed.ok) {
        if (confirmed.reason === 'wrong_status') {
          await retireStale(ctx, confirmed.currentStatus);
          return true;
        }
        await ctx.answerCallbackQuery({ text: '⚠️ Не получилось подтвердить' }).catch(() => {});
        await replyTransitionFailure(ctx, confirmed, 'подтвердить', bookingId);
        return true;
      }
      await ctx.answerCallbackQuery({ text: '✅ Подтверждено' }).catch(() => {});

      const delivered = await notifyClientBookingStatus(supabase, bookingId, 'confirmed');
      const note = await notDeliveredNote(supabase, bookingId, delivered);

      const originalText = ctx.callbackQuery.message?.text || 'Заказ';
      try {
        await ctx.editMessageText(originalText + '\n\n✅ ЗАКАЗ ПОДТВЕРЖДЁН' + note, {
          reply_markup: undefined,
        });
      } catch {
        await ctx.reply('✅ Заказ подтверждён!', {
          message_thread_id: ctx.callbackQuery.message?.message_thread_id,
        });
      }

      console.log(`[CALLBACK] Booking ${bookingId} confirmed via notification`);
      // Requests still waiting on days this booking just filled -> hint.
      await reportWaitingOnFullDays(supabase, bookingId);
      return true;
    }

    // ========================================
    // BOOKING NOTIFICATIONS: Reject
    // ========================================
    if (data.startsWith('reject_')) {
      // Step 1: ask for a reason (shown to the client). Nothing changes yet.
      const bookingId = data.replace('reject_', '');
      const { data: cur } = await supabase.from('bookings').select('status').eq('id', bookingId).maybeSingle();
      if (cur && !['pending', 'confirmed'].includes(cur.status as string)) {
        await retireStale(ctx, cur.status as string);
        return true;
      }
      await ctx.answerCallbackQuery({ text: 'Выберите причину' });
      const reasonRows = REJECT_REASON_BUTTONS.map((r) => [
        { text: r.label, callback_data: `rjr_${bookingId}_${r.code}` },
      ]);
      reasonRows.push([{ text: '↩️ Не отклонять', callback_data: `rjback_${bookingId}` }]);
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: reasonRows } });
      return true;
    }

    if (data.startsWith('rjback_')) {
      const bookingId = data.replace('rjback_', '');
      await ctx.answerCallbackQuery();
      await ctx.editMessageReplyMarkup({
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✅ Подтвердить', callback_data: `confirm_${bookingId}` },
              { text: '❌ Отклонить', callback_data: `reject_${bookingId}` },
            ],
            [{ text: '📞 Связаться', callback_data: `contact_${bookingId}` }],
          ],
        },
      });
      return true;
    }

    if (data.startsWith('rjr_')) {
      // Step 2: rjr_<uuid>_<code>
      const rest = data.slice('rjr_'.length);
      const bookingId = rest.slice(0, 36);
      const reason = reasonFromCode(rest.slice(37));
      console.log(`[CALLBACK] Reject booking notification: ${bookingId}`);

      // Same guard as confirm: pending or confirmed bookings can be rejected;
      // cancelled / already rejected / completed ones are left untouched.
      const rejected = await transitionBookingStatus(
        supabase,
        bookingId,
        ['pending', 'confirmed'],
        'rejected',
        reason
      );
      if (!rejected.ok) {
        if (rejected.reason === 'wrong_status') {
          await retireStale(ctx, rejected.currentStatus);
          return true;
        }
        await ctx.answerCallbackQuery({ text: '⚠️ Не получилось отклонить' }).catch(() => {});
        await replyTransitionFailure(ctx, rejected, 'отклонить', bookingId);
        return true;
      }
      await ctx.answerCallbackQuery({ text: '❌ Отклонено' }).catch(() => {});

      const delivered = await notifyClientBookingStatus(supabase, bookingId, 'rejected', reason);
      const note = await notDeliveredNote(supabase, bookingId, delivered);

      const originalText = ctx.callbackQuery.message?.text || 'Заказ';
      const reasonLine = reason ? `\nПричина: ${reason}` : '';
      try {
        await ctx.editMessageText(originalText + '\n\n❌ ЗАКАЗ ОТКЛОНЁН' + reasonLine + note, {
          reply_markup: undefined,
        });
      } catch {
        await ctx.reply('❌ Заказ отклонён' + reasonLine + note, {
          message_thread_id: ctx.callbackQuery.message?.message_thread_id,
        });
      }

      console.log(`[CALLBACK] Booking ${bookingId} rejected via notification`);
      return true;
    }

    // ========================================
    // BOOKING NOTIFICATIONS: Contact
    // ========================================
    if (data.startsWith('contact_')) {
      const bookingId = data.replace('contact_', '');
      const threadId = ctx.callbackQuery.message?.message_thread_id;
      console.log(`[CALLBACK] Contact for booking: ${bookingId}`);

      await ctx.answerCallbackQuery({ text: '📞 Загружаем...' });

      // Same block as in "cannot confirm": reference, client, dog, dates,
      // tappable phone, Telegram username and a link to the client's topic
      // (client-typed fields are HTML-escaped inside bookingContactBlock).
      const info = await bookingContactBlock(bookingId);
      if (!info) {
        await ctx.reply('❌ Заказ не найден', { message_thread_id: threadId });
        return true;
      }

      const hint = info.hasTopic
        ? 'Ответить клиенту: откройте «топик клиента» и напишите там, бот перешлёт ему в личку.'
        : 'Клиент ещё не писал боту, поэтому личного топика нет, а бот не может написать ему первым (так устроен Telegram). Позвоните или напишите ему в Telegram по нику.';

      await ctx.api.sendMessage(ctx.chat!.id, `📞 <b>Контакт клиента</b>\n\n${info.html}\n\n${hint}`, {
        parse_mode: 'HTML',
        message_thread_id: threadId,
        link_preview_options: { is_disabled: true },
      });

      console.log(`[CALLBACK] Contact sent for booking ${bookingId}`);
      return true;
    }

  return false;
}
