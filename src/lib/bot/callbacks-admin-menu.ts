// Telegram bot: admin panel buttons (bookings list, stats, export, booking card).
// Moved out of the callback router in src/app/api/telegram/forum/route.ts as is
// (return true = handled; bot.api is the same object as ctx.api).
import { InputFile } from 'grammy';
import ExcelJS from 'exceljs';
import {
  format,
  startOfMonth,
  endOfMonth,
  eachDayOfInterval,
  parseISO,
} from 'date-fns';
import { notifyClientBookingStatus, retireBookingButtons } from '@/lib/telegram-notify';
import { reportWaitingOnFullDays } from '@/lib/full-days';
import { getServiceName, type ServiceType } from '@/config/pricing';
import { formatHours, formatSlots, type VisitSlot } from '@/lib/visit-slots';
import type { Context, Filter } from 'grammy';
import { ADMIN_GROUP_ID, getAdminThreadId, getSupabaseAdmin, escapeHtml } from './shared';
import { ADMIN_CB_BOOKINGS, ADMIN_CB_STATS, ADMIN_CB_EXPORT, getAdminPanelKeyboard } from './admin-panel';
import { transitionBookingStatus, notDeliveredNote, replyTransitionFailure } from './transitions';

export type CallbackCtx = Filter<Context, 'callback_query:data'>;

export async function handleAdminMenuCallback(ctx: CallbackCtx, data: string): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  const threadId = getAdminThreadId();
    // ========================================
    // ADMIN MENU: Show bookings list
    // ========================================
    if (data === ADMIN_CB_BOOKINGS) {
      console.log(`[CALLBACK] Admin menu: bookings`);
      await ctx.answerCallbackQuery({ text: '📋 Загрузка...' });

      const today = format(new Date(), 'yyyy-MM-dd');
      const { data: bookings, error } = await supabase
        .from('bookings')
        .select(`
          id, start_date, status,
          profiles:user_id (full_name),
          pets:pet_id (name)
        `)
        .gte('end_date', today)
        .in('status', ['pending', 'confirmed'])
        .order('start_date', { ascending: true })
        .limit(20);

      if (error) {
        console.error('[CALLBACK] Error fetching bookings:', error);
        await ctx.api.sendMessage(ADMIN_GROUP_ID, '❌ Ошибка при загрузке бронирований', {
          message_thread_id: threadId,
        });
        return true;
      }

      if (!bookings || bookings.length === 0) {
        await ctx.api.sendMessage(ADMIN_GROUP_ID, '📭 Нет активных бронирований', {
          message_thread_id: threadId,
        });
        return true;
      }

      const buttons = bookings.map((b) => {
        const profile = b.profiles as unknown as { full_name: string } | null;
        const pet = b.pets as unknown as { name: string } | null;
        const date = format(parseISO(b.start_date), 'dd.MM');
        const name = profile?.full_name?.split(' ')[0] || 'Клиент';
        const petName = pet?.name || '🐕';
        const statusIcon = b.status === 'confirmed' ? '✅' : '⏳';
        return [{ text: `${statusIcon} ${date} ${name} (${petName})`, callback_data: `adm_book_${b.id}` }];
      });

      // Add back to menu button
      buttons.push([{ text: '🔙 Меню', callback_data: 'adm_menu_back' }]);

      await ctx.api.sendMessage(ADMIN_GROUP_ID, '📋 <b>Активные бронирования:</b>', {
        parse_mode: 'HTML',
        message_thread_id: threadId,
        reply_markup: { inline_keyboard: buttons },
      });
      return true;
    }

    // ========================================
    // ADMIN MENU: Show statistics
    // ========================================
    if (data === ADMIN_CB_STATS) {
      console.log(`[CALLBACK] Admin menu: stats`);
      await ctx.answerCallbackQuery({ text: '📊 Загрузка...' });

      const now = new Date();
      const monthStart = format(startOfMonth(now), 'yyyy-MM-dd');
      const monthEnd = format(endOfMonth(now), 'yyyy-MM-dd');

      const { data: bookings } = await supabase
        .from('bookings')
        .select('id, status, start_date, end_date, total_price')
        .gte('created_at', monthStart + 'T00:00:00')
        .lte('created_at', monthEnd + 'T23:59:59');

      const { count: newClients } = await supabase
        .from('profiles')
        .select('id', { count: 'exact', head: true })
        .gte('created_at', monthStart + 'T00:00:00')
        .lte('created_at', monthEnd + 'T23:59:59');

      const totalBookings = bookings?.length || 0;
      const cancelled = bookings?.filter(b => b.status === 'cancelled' || b.status === 'rejected').length || 0;
      const confirmed = bookings?.filter(b => b.status === 'confirmed' || b.status === 'completed').length || 0;
      const revenue = bookings
        ?.filter(b => b.status === 'confirmed' || b.status === 'completed')
        .reduce((sum, b) => sum + (b.total_price || 0), 0) || 0;
      const cancelRate = totalBookings > 0 ? Math.round((cancelled / totalBookings) * 100) : 0;

      // Single source of truth: read capacity from app_settings (fallback 3)
      const { data: capacityRow } = await supabase
        .from('app_settings')
        .select('max_capacity')
        .eq('id', 1)
        .maybeSingle();
      const MAX_CAPACITY = (capacityRow?.max_capacity as number) ?? 3;
      const daysInMonth = eachDayOfInterval({ start: startOfMonth(now), end: now });
      let fullDays = 0;
      for (const day of daysInMonth) {
        const dayStr = format(day, 'yyyy-MM-dd');
        const activeOnDay = bookings?.filter(b => {
          if (b.status === 'cancelled' || b.status === 'rejected') return false;
          return b.start_date <= dayStr && b.end_date >= dayStr;
        }).length || 0;
        if (activeOnDay >= MAX_CAPACITY) fullDays++;
      }
      const loadFactor = Math.round((fullDays / daysInMonth.length) * 100);

      const monthName = format(now, 'MMMM yyyy');

      const statsMessage =
        `📊 <b>Статистика за ${monthName}</b>\n\n` +
        `👥 Новых клиентов: <b>${newClients || 0}</b>\n` +
        `📅 Всего бронирований: <b>${totalBookings}</b>\n` +
        `✅ Подтверждено: <b>${confirmed}</b>\n` +
        `❌ Отменено: <b>${cancelled}</b> (${cancelRate}%)\n` +
        `💰 Выручка: <b>${revenue} GEL</b>\n` +
        `📈 Загрузка: <b>${loadFactor}%</b> (${fullDays} полных дней)`;

      await ctx.api.sendMessage(ADMIN_GROUP_ID, statsMessage, {
        parse_mode: 'HTML',
        message_thread_id: threadId,
        reply_markup: { inline_keyboard: [[{ text: '🔙 Меню', callback_data: 'adm_menu_back' }]] },
      });
      return true;
    }

    // ========================================
    // ADMIN MENU: Export report
    // ========================================
    if (data === ADMIN_CB_EXPORT) {
      console.log(`[CALLBACK] Admin menu: export`);
      await ctx.answerCallbackQuery({ text: '📉 Генерация отчета...' });

      const { data: bookings } = await supabase
        .from('bookings')
        .select(`
          id, created_at, start_date, end_date, status, total_price, service_type, user_id,
          profiles:user_id (full_name, phone),
          pets:pet_id (name)
        `)
        .order('created_at', { ascending: false })
        .limit(5000);

      if (!bookings || bookings.length === 0) {
        await ctx.api.sendMessage(ADMIN_GROUP_ID, '📭 Нет данных для экспорта', { message_thread_id: threadId });
        return true;
      }

      const now = new Date();
      const monthStart = format(startOfMonth(now), 'yyyy-MM-dd');

      const thisMonthBookings = bookings.filter(b => b.created_at >= monthStart + 'T00:00:00');
      const totalRevenue = bookings.filter(b => b.status === 'confirmed' || b.status === 'completed').reduce((sum, b) => sum + (b.total_price || 0), 0);
      const thisMonthRevenue = thisMonthBookings.filter(b => b.status === 'confirmed' || b.status === 'completed').reduce((sum, b) => sum + (b.total_price || 0), 0);

      const kpiData = [
        ['Метрика', 'Значение'],
        ['Всего бронирований', bookings.length],
        ['Бронирований за месяц', thisMonthBookings.length],
        ['Общая выручка (GEL)', totalRevenue],
        ['Выручка за месяц (GEL)', thisMonthRevenue],
        ['Подтверждено', bookings.filter(b => b.status === 'confirmed').length],
        ['Отменено', bookings.filter(b => b.status === 'cancelled' || b.status === 'rejected').length],
        ['В ожидании', bookings.filter(b => b.status === 'pending').length],
      ];

      const clientStats = new Map<string, { name: string; phone: string; visits: number; cancellations: number; lastVisit: string }>();
      for (const b of bookings) {
        const profile = b.profiles as unknown as { full_name: string; phone: string } | null;
        const id = b.user_id;
        if (!id) continue;
        const existing = clientStats.get(id);
        const isCancelled = b.status === 'cancelled' || b.status === 'rejected';
        const isSuccess = b.status === 'confirmed' || b.status === 'completed';
        if (existing) {
          if (isCancelled) existing.cancellations++;
          if (isSuccess) existing.visits++;
          if (b.end_date > existing.lastVisit) existing.lastVisit = b.end_date;
        } else {
          clientStats.set(id, {
            name: profile?.full_name || 'Unknown',
            phone: profile?.phone || '',
            visits: isSuccess ? 1 : 0,
            cancellations: isCancelled ? 1 : 0,
            lastVisit: b.end_date,
          });
        }
      }

      const clientsData = [
        ['Имя', 'Телефон', 'Успешных визитов', 'Отмен', 'Последний визит'],
        ...Array.from(clientStats.values()).sort((a, b) => b.visits - a.visits).map(c => [c.name, c.phone, c.visits, c.cancellations, c.lastVisit]),
      ];

      const logData = [
        ['Дата создания', 'Клиент', 'Питомец', 'Даты', 'Услуга', 'Сумма', 'Статус'],
        ...bookings.map(b => {
          const profile = b.profiles as unknown as { full_name: string } | null;
          const pet = b.pets as unknown as { name: string } | null;
          return [
            format(parseISO(b.created_at), 'dd.MM.yyyy HH:mm'),
            profile?.full_name || 'Unknown',
            pet?.name || '-',
            `${format(parseISO(b.start_date), 'dd.MM')} - ${format(parseISO(b.end_date), 'dd.MM')}`,
            b.service_type,
            b.total_price,
            b.status,
          ];
        }),
      ];

      // Create Excel workbook using ExcelJS (safer than xlsx)
      const workbook = new ExcelJS.Workbook();
      workbook.creator = 'TbiliDog Bot';
      workbook.created = now;

      // Guard against CSV/formula injection: Excel/Sheets execute a cell whose
      // text starts with = + - @ (or a leading tab/CR). Client-supplied names,
      // phones, pet names and service types flow into these sheets from the
      // public lead/booking forms, so prefix risky strings with an apostrophe
      // to force them to be treated as literal text.
      const sanitizeCell = (v: unknown) =>
        typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;

      // KPI Sheet
      const kpiSheet = workbook.addWorksheet('KPI');
      kpiData.forEach(row => kpiSheet.addRow(row.map(sanitizeCell)));
      kpiSheet.getColumn(1).width = 25;
      kpiSheet.getColumn(2).width = 15;

      // Clients Rank Sheet
      const clientsSheet = workbook.addWorksheet('Clients Rank');
      clientsData.forEach(row => clientsSheet.addRow(row.map(sanitizeCell)));
      clientsSheet.columns.forEach(col => col.width = 18);

      // Log Sheet
      const logSheet = workbook.addWorksheet('Log');
      logData.forEach(row => logSheet.addRow(row.map(sanitizeCell)));
      logSheet.columns.forEach(col => col.width = 15);

      const buffer = await workbook.xlsx.writeBuffer();
      const fileName = `TbiliDog_Report_${format(now, 'yyyy-MM-dd')}.xlsx`;

      await ctx.api.sendDocument(ADMIN_GROUP_ID, new InputFile(Buffer.from(buffer as ArrayBuffer), fileName), {
        caption: `📊 Отчет за ${format(now, 'dd.MM.yyyy')}`,
        message_thread_id: threadId,
      });

      console.log(`[CALLBACK] Excel report sent: ${fileName}`);
      return true;
    }

    // ========================================
    // ADMIN MENU: Back to main menu
    // ========================================
    if (data === 'adm_menu_back') {
      console.log(`[CALLBACK] Admin menu: back`);
      await ctx.answerCallbackQuery();

      await ctx.api.sendMessage(ADMIN_GROUP_ID, '🛠 <b>Панель администратора</b>\n\nВыберите действие:', {
        parse_mode: 'HTML',
        message_thread_id: threadId,
        reply_markup: getAdminPanelKeyboard(),
      });
      return true;
    }

    // ========================================
    // ADMIN PANEL: View booking details
    // ========================================
    if (data.startsWith('adm_book_')) {
      const bookingId = data.replace('adm_book_', '');
      console.log(`[CALLBACK] Admin view booking: ${bookingId}`);

      if (!bookingId) {
        await ctx.answerCallbackQuery({ text: '❌ ID не найден', show_alert: true });
        return true;
      }

      await ctx.answerCallbackQuery({ text: '📋 Загрузка...' });

      const { data: booking, error } = await supabase
        .from('bookings')
        .select(`
          id, start_date, end_date, status, total_price, service_type, service_types, notes,
          visit_slots, hours_per_day,
          profiles:user_id (full_name, phone),
          pets:pet_id (name, breed)
        `)
        .eq('id', bookingId)
        .single();

      if (error || !booking) {
        console.error('[CALLBACK] Booking not found:', error);
        await ctx.reply('❌ Бронь не найдена');
        return true;
      }

      const profile = booking.profiles as unknown as { full_name: string; phone: string } | null;
      const pet = booking.pets as unknown as { name: string; breed: string } | null;

      const statusText: Record<string, string> = {
        pending: '⏳ Ожидает',
        confirmed: '✅ Подтверждено',
        rejected: '❌ Отклонено',
        cancelled: '🚫 Отменено',
        completed: '✔️ Завершено',
      };

      const clientPhone = profile?.phone || 'Не указан';
      const phoneDisplay = clientPhone !== 'Не указан'
        ? `<a href="tel:${clientPhone.replace(/\s/g, '')}">${clientPhone}</a>`
        : clientPhone;

      const details =
        `📋 <b>Детали бронирования</b>\n\n` +
        // Client-typed fields are escaped: a "<" in a name used to break the
        // HTML parse and the card was not shown at all.
        `👤 <b>Клиент:</b> ${escapeHtml(profile?.full_name || 'Клиент')}\n` +
        `📱 <b>Телефон:</b> ${phoneDisplay}\n` +
        `🐕 <b>Питомец:</b> ${escapeHtml(pet?.name || '-')} (${escapeHtml(pet?.breed || 'порода не указана')})\n` +
        `📅 <b>Даты:</b> ${format(parseISO(booking.start_date), 'dd.MM.yyyy')} - ${format(parseISO(booking.end_date), 'dd.MM.yyyy')}\n` +
        `🛎 <b>Услуга:</b> ${escapeHtml(
          ((Array.isArray(booking.service_types) && booking.service_types.length > 0
            ? booking.service_types
            : [booking.service_type]) as ServiceType[])
            .map((s) => getServiceName(s))
            .join(', ')
        )}\n` +
        (Array.isArray(booking.visit_slots) && booking.visit_slots.length > 0
          ? `🏠 <b>Визиты:</b> ${escapeHtml(
              formatSlots(booking.visit_slots as VisitSlot[]) +
                (booking.hours_per_day ? ` (${formatHours(Number(booking.hours_per_day))} ч/день)` : '')
            )}\n`
          : '') +
        `💰 <b>Сумма:</b> ${booking.total_price} GEL\n` +
        `📊 <b>Статус:</b> ${statusText[booking.status] || booking.status}\n` +
        (booking.notes ? `\n💬 <b>Заметки:</b> ${escapeHtml(booking.notes)}` : '');

      const buttons = [];
      if (booking.status === 'pending') {
        buttons.push([
          { text: '✅ Подтвердить', callback_data: `adm_confirm_${bookingId}` },
          { text: '❌ Отклонить', callback_data: `adm_cancel_${bookingId}` },
        ]);
      } else if (booking.status === 'confirmed') {
        buttons.push([{ text: '❌ Отменить бронь', callback_data: `adm_cancel_${bookingId}` }]);
      }
      buttons.push([{ text: '🔙 Назад к списку', callback_data: 'adm_back_list' }]);

      await ctx.editMessageText(details, {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons },
      });

      console.log(`[CALLBACK] Booking ${bookingId} details shown`);
      return true;
    }

    // ========================================
    // ADMIN PANEL: Confirm booking
    // ========================================
    if (data.startsWith('adm_confirm_')) {
      const bookingId = data.replace('adm_confirm_', '');
      console.log(`[CALLBACK] Admin confirm booking: ${bookingId}`);

      await ctx.answerCallbackQuery({ text: '⏳ Подтверждаем...' });

      const confirmed = await transitionBookingStatus(supabase, bookingId, ['pending'], 'confirmed');
      if (!confirmed.ok) {
        await replyTransitionFailure(ctx, confirmed, 'подтвердить', bookingId);
        return true;
      }

      const delivered = await notifyClientBookingStatus(supabase, bookingId, 'confirmed');
      const note = escapeHtml(await notDeliveredNote(supabase, bookingId, delivered));

      await ctx.editMessageText('✅ <b>Бронирование подтверждено!</b>' + note, {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '🔙 Назад к списку', callback_data: 'adm_back_list' }]],
        },
      });

      // The request card in the group must not keep live buttons.
      await retireBookingButtons(supabase, bookingId, '✅ Подтверждено через меню бота /admin.');
      console.log(`[CALLBACK] Booking ${bookingId} confirmed`);
      // Requests still waiting on days this booking just filled -> hint.
      await reportWaitingOnFullDays(supabase, bookingId);
      return true;
    }

    // ========================================
    // ADMIN PANEL: Cancel/Reject booking
    // ========================================
    if (data.startsWith('adm_cancel_')) {
      const bookingId = data.replace('adm_cancel_', '');
      console.log(`[CALLBACK] Admin cancel booking: ${bookingId}`);

      await ctx.answerCallbackQuery({ text: '⏳ Отменяем...' });

      const cancelled = await transitionBookingStatus(
        supabase,
        bookingId,
        ['pending', 'confirmed'],
        'cancelled'
      );
      if (!cancelled.ok) {
        await replyTransitionFailure(ctx, cancelled, 'отменить', bookingId);
        return true;
      }

      const delivered = await notifyClientBookingStatus(supabase, bookingId, 'cancelled');
      const note = escapeHtml(await notDeliveredNote(supabase, bookingId, delivered));

      await ctx.editMessageText('🚫 <b>Бронирование отменено</b>' + note, {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '🔙 Назад к списку', callback_data: 'adm_back_list' }]],
        },
      });

      await retireBookingButtons(supabase, bookingId, '🚫 Отменено через меню бота /admin.');
      console.log(`[CALLBACK] Booking ${bookingId} cancelled`);
      return true;
    }

    // ========================================
    // ADMIN PANEL: Back to bookings list
    // ========================================
    if (data === 'adm_back_list') {
      console.log(`[CALLBACK] Admin back to list`);

      await ctx.answerCallbackQuery({ text: '📋 Загрузка...' });

      const today = format(new Date(), 'yyyy-MM-dd');
      const { data: bookings } = await supabase
        .from('bookings')
        .select(`
          id, start_date, status,
          profiles:user_id (full_name),
          pets:pet_id (name)
        `)
        .gte('end_date', today)
        .in('status', ['pending', 'confirmed'])
        .order('start_date', { ascending: true })
        .limit(20);

      if (!bookings || bookings.length === 0) {
        await ctx.editMessageText('📭 Нет активных бронирований');
        return true;
      }

      const buttons = bookings.map((b) => {
        const profile = b.profiles as unknown as { full_name: string } | null;
        const pet = b.pets as unknown as { name: string } | null;
        const date = format(parseISO(b.start_date), 'dd.MM');
        const name = profile?.full_name?.split(' ')[0] || 'Клиент';
        const petName = pet?.name || '🐕';
        const statusIcon = b.status === 'confirmed' ? '✅' : '⏳';

        return [{
          text: `${statusIcon} ${date} ${name} (${petName})`,
          callback_data: `adm_book_${b.id}`,
        }];
      });

      await ctx.editMessageText('📋 <b>Активные бронирования:</b>', {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: buttons },
      });

      console.log(`[CALLBACK] Bookings list shown`);
      return true;
    }

  return false;
}
