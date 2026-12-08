// Telegram bot: buttons on lead notifications (book, contact, done).
// Moved out of the callback router in src/app/api/telegram/forum/route.ts as is
// (return true = handled; bot.api is the same object as ctx.api).
import { reportWaitingOnFullDays } from '@/lib/full-days';
import type { Context, Filter } from 'grammy';
import { getSupabaseAdmin, escapeHtml } from './shared';

export type CallbackCtx = Filter<Context, 'callback_query:data'>;

export async function handleLeadCallback(ctx: CallbackCtx, data: string): Promise<boolean> {
  const supabase = getSupabaseAdmin();
    // ========================================
    // LEAD NOTIFICATIONS: Convert to a confirmed booking (occupies the calendar)
    // ========================================
    if (data.startsWith('lead_book_')) {
      const leadId = data.replace('lead_book_', '');
      const leadThreadId = ctx.callbackQuery.message?.message_thread_id;
      console.log(`[CALLBACK] Convert lead to booking: ${leadId}`);

      await ctx.answerCallbackQuery({ text: '⏳ Оформляем бронь...' });

      const { data: lead, error: leadErr } = await supabase
        .from('leads')
        .select('*')
        .eq('id', leadId)
        .single();
      if (leadErr || !lead) {
        await ctx.reply('❌ Заявка не найдена', { message_thread_id: leadThreadId });
        return true;
      }

      // Dates are required to occupy the calendar.
      if (!lead.start_date || !lead.end_date) {
        await ctx.reply(
          '⚠️ В заявке нет дат. Уточните их у клиента и оформите бронь вручную.',
          { message_thread_id: leadThreadId }
        );
        return true;
      }

      // 1) Guest profile, matched by phone (unique). auth_user_id stays null.
      let profileId: string;
      const { data: existingProfile } = await supabase
        .from('profiles')
        .select('id')
        .eq('phone', lead.phone)
        .maybeSingle();
      if (existingProfile) {
        profileId = existingProfile.id;
      } else {
        const { data: newProfile, error: pErr } = await supabase
          .from('profiles')
          .insert({
            full_name: lead.full_name,
            phone: lead.phone,
            telegram_username: lead.telegram_username || null,
          })
          .select('id')
          .single();
        if (pErr || !newProfile) {
          console.error('[CALLBACK] lead->profile error:', pErr);
          await ctx.reply('❌ Не удалось создать профиль клиента', { message_thread_id: leadThreadId });
          return true;
        }
        profileId = newProfile.id;
      }

      // 2) Pet (find by name under this profile, else create).
      const petName = lead.pet_name || 'Питомец';
      let petId: string;
      const { data: existingPet } = await supabase
        .from('pets')
        .select('id')
        .eq('owner_id', profileId)
        .eq('name', petName)
        .maybeSingle();
      if (existingPet) {
        petId = existingPet.id;
      } else {
        const { data: newPet, error: petErr } = await supabase
          .from('pets')
          .insert({
            owner_id: profileId,
            name: petName,
            breed: lead.pet_breed || null,
            age:
              lead.pet_age !== null &&
              lead.pet_age !== undefined &&
              Number.isFinite(Number(lead.pet_age))
                ? Number(lead.pet_age)
                : null,
          })
          .select('id')
          .single();
        if (petErr || !newPet) {
          console.error('[CALLBACK] lead->pet error:', petErr);
          await ctx.reply('❌ Не удалось создать питомца', { message_thread_id: leadThreadId });
          return true;
        }
        petId = newPet.id;
      }

      // 3) Confirmed booking — occupies the calendar for those dates.
      const services: string[] = Array.isArray(lead.service_types) ? lead.service_types : [];
      const primary = services[0] || 'hotel';
      const { data: booking, error: bErr } = await supabase
        .from('bookings')
        .insert({
          user_id: profileId,
          pet_id: petId,
          start_date: lead.start_date,
          end_date: lead.end_date,
          service_type: primary,
          service_types: services.length ? services : [primary],
          payment_method: 'cash',
          total_price: lead.estimated_price ?? 0,
          status: 'confirmed',
          notes: lead.notes || null,
        })
        .select('id')
        .single();
      if (bErr || !booking) {
        console.error('[CALLBACK] lead->booking error:', bErr);
        const msg = (bErr?.message || '').toLowerCase();
        const closed = msg.includes('закрыт');
        const noSpots = msg.includes('not available') || msg.includes('заняты');
        await ctx.reply(
          closed
            ? '❌ На эти даты приём закрыт, бронь не оформлена. Откройте даты в /admin/bookings. Заявка осталась открытой.'
            : noSpots
              ? '❌ На эти даты нет свободных мест, бронь не оформлена. Заявка осталась открытой.'
              : '❌ Не удалось создать бронь',
          { message_thread_id: leadThreadId }
        );
        return true;
      }

      // Requests still waiting on days this booking just filled -> hint.
      await reportWaitingOnFullDays(supabase, booking.id as string);

      // 4) Mark the lead converted.
      await supabase.from('leads').update({ status: 'converted' }).eq('id', leadId);

      const ref = (booking.id as string).slice(0, 8).toUpperCase();
      const originalText = ctx.callbackQuery.message?.text || 'Заявка';
      try {
        await ctx.editMessageText(
          originalText + `\n\n✅ ОФОРМЛЕНО В БРОНЬ #${ref}, даты заняты в календаре`,
          { reply_markup: undefined }
        );
      } catch {
        await ctx.reply(`✅ Бронь оформлена #${ref}, даты заняты`, {
          message_thread_id: leadThreadId,
        });
      }

      console.log(`[CALLBACK] Lead ${leadId} -> booking ${booking.id}`);
      return true;
    }

    // ========================================
    // LEAD NOTIFICATIONS: Contact
    // ========================================
    if (data.startsWith('lead_contact_')) {
      const leadId = data.replace('lead_contact_', '');
      const leadThreadId = ctx.callbackQuery.message?.message_thread_id;
      console.log(`[CALLBACK] Contact for lead: ${leadId}`);

      await ctx.answerCallbackQuery({ text: '📞 Загружаем...' });

      const { data: lead, error } = await supabase
        .from('leads')
        .select('full_name, phone, telegram_username')
        .eq('id', leadId)
        .single();

      if (error || !lead) {
        await ctx.reply('❌ Заявка не найдена', { message_thread_id: leadThreadId });
        return true;
      }

      const clientPhone = lead.phone || 'Не указан';
      const phoneLink = lead.phone
        ? `<a href="tel:${lead.phone.replace(/\s/g, '')}">${escapeHtml(clientPhone)}</a>`
        : clientPhone;
      const tgLine = lead.telegram_username
        ? `\n💬 <b>Telegram:</b> @${escapeHtml(lead.telegram_username.replace(/^@/, ''))}`
        : '';

      await ctx.api.sendMessage(ctx.chat!.id,
        `📞 <b>Контакт по заявке</b>\n\n` +
        `👤 <b>Имя:</b> ${escapeHtml(lead.full_name || 'Клиент')}\n` +
        `📱 <b>Телефон:</b> ${phoneLink}${tgLine}`,
        { parse_mode: 'HTML', message_thread_id: leadThreadId }
      );

      console.log(`[CALLBACK] Contact sent for lead ${leadId}`);
      return true;
    }

    // ========================================
    // LEAD NOTIFICATIONS: Mark handled
    // ========================================
    if (data.startsWith('lead_done_')) {
      const leadId = data.replace('lead_done_', '');
      console.log(`[CALLBACK] Mark lead handled: ${leadId}`);

      await ctx.answerCallbackQuery({ text: '✅ Отмечаем...' });

      const { error } = await supabase
        .from('leads')
        .update({ status: 'closed' })
        .eq('id', leadId);

      if (error) {
        await ctx.reply('❌ Ошибка: заявка не найдена');
        return true;
      }

      const originalText = ctx.callbackQuery.message?.text || 'Заявка';
      try {
        await ctx.editMessageText(originalText + '\n\n✅ ОБРАБОТАНО', {
          reply_markup: undefined,
        });
      } catch {
        await ctx.reply('✅ Заявка обработана', {
          message_thread_id: ctx.callbackQuery.message?.message_thread_id,
        });
      }

      console.log(`[CALLBACK] Lead ${leadId} marked handled`);
      return true;
    }

  return false;
}
