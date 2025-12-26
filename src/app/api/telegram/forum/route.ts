// ============================================
// Telegram Forum Bot Webhook Handler
// Bridges private messages with forum topics
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { Bot, webhookCallback, GrammyError, HttpError, InputFile } from 'grammy';
import type { Message, Update } from 'grammy/types';
import * as XLSX from 'xlsx';
import {
  format,
  startOfMonth,
  endOfMonth,
  eachDayOfInterval,
  parseISO,
  isWithinInterval,
} from 'date-fns';

// ============================================
// CONFIGURATION
// ============================================

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN!;
const ADMIN_GROUP_ID_RAW = process.env.TELEGRAM_ADMIN_GROUP_ID || '';
// Parse and normalize the group ID (handle potential spaces, ensure it's a number)
const ADMIN_GROUP_ID = parseInt(ADMIN_GROUP_ID_RAW.trim(), 10);

// Admin control thread ID (for "Управление" topic)
// Set this to the thread_id of your control topic, or 0 to use current thread
const ADMIN_CONTROL_THREAD_ID = parseInt(process.env.TELEGRAM_ADMIN_CONTROL_THREAD_ID || '0', 10);

// Extract bot's own ID from token (format: "123456789:ABC...")
const BOT_ID = BOT_TOKEN ? parseInt(BOT_TOKEN.split(':')[0], 10) : 0;

// Validate required env vars
if (!BOT_TOKEN) {
  console.error('[FORUM BOT] TELEGRAM_BOT_TOKEN is not set');
}
if (!ADMIN_GROUP_ID_RAW || isNaN(ADMIN_GROUP_ID)) {
  console.error('[FORUM BOT] TELEGRAM_ADMIN_GROUP_ID is not set or invalid:', ADMIN_GROUP_ID_RAW);
} else {
  console.log('[FORUM BOT] Configured for group ID:', ADMIN_GROUP_ID, 'Bot ID:', BOT_ID, 'Control thread:', ADMIN_CONTROL_THREAD_ID || 'auto');
}

/**
 * Get admin control thread ID - ALWAYS use configured thread for admin panel
 * No fallback - admin menu must go to the designated control thread
 */
function getAdminThreadId(): number | undefined {
  if (ADMIN_CONTROL_THREAD_ID && ADMIN_CONTROL_THREAD_ID !== 0) {
    return ADMIN_CONTROL_THREAD_ID;
  }
  // Return undefined if not configured - will send to General
  return undefined;
}

// ============================================
// SUPABASE CLIENT
// ============================================

function getSupabaseAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    }
  );
}

// ============================================
// TYPES
// ============================================

interface ThreadRecord {
  telegram_user_id: number;
  thread_id: number;
  username: string | null;
  first_name: string;
  last_name: string | null;
}

interface TelegramApiError {
  error_code: number;
  description: string;
}

// Error codes that indicate thread doesn't exist
const THREAD_NOT_FOUND_ERRORS = [
  'message thread not found',
  'thread not found',
  'TOPIC_DELETED',
  'TOPIC_CLOSED',
];

// ============================================
// HELPER FUNCTIONS
// ============================================

/**
 * Get user display name for topic title
 */
function getUserDisplayName(
  firstName: string,
  lastName?: string | null,
  username?: string | null
): string {
  let name = firstName;
  if (lastName) {
    name += ` ${lastName}`;
  }
  if (username) {
    name += ` (@${username})`;
  }
  return name.slice(0, 128); // Telegram topic name limit
}

/**
 * Check if error indicates thread doesn't exist
 */
function isThreadNotFoundError(error: unknown): boolean {
  if (error instanceof GrammyError) {
    const description = error.description.toLowerCase();
    return THREAD_NOT_FOUND_ERRORS.some((e) => description.includes(e.toLowerCase()));
  }
  return false;
}

/**
 * Get or create thread for user with proper concurrency handling
 */
async function getOrCreateThread(
  bot: Bot,
  supabase: ReturnType<typeof getSupabaseAdmin>,
  userId: number,
  firstName: string,
  lastName?: string | null,
  username?: string | null
): Promise<{ threadId: number; isNew: boolean }> {
  // Try to get existing thread
  const { data: existing, error: selectError } = await supabase
    .from('telegram_threads')
    .select('thread_id, first_name, username')
    .eq('telegram_user_id', userId)
    .single();

  if (selectError && selectError.code !== 'PGRST116') {
    // PGRST116 = not found, which is expected for new users
    console.error('Error fetching thread:', selectError);
    throw new Error('Database error while fetching thread');
  }

  if (existing) {
    // Update user info if changed (async, don't await)
    if (existing.first_name !== firstName || existing.username !== username) {
      void (async () => {
        try {
          await supabase
            .from('telegram_threads')
            .update({
              first_name: firstName,
              last_name: lastName,
              username: username,
              updated_at: new Date().toISOString(),
            })
            .eq('telegram_user_id', userId);
        } catch (err) {
          console.error('Failed to update user info:', err);
        }
      })();
    }

    return { threadId: existing.thread_id, isNew: false };
  }

  // Create new forum topic
  const topicName = getUserDisplayName(firstName, lastName, username);

  try {
    const topic = await bot.api.createForumTopic(ADMIN_GROUP_ID, topicName, {
      icon_color: 0x6FB9F0, // Light blue
    });

    // Use upsert to handle race conditions
    const { error: upsertError } = await supabase.from('telegram_threads').upsert(
      {
        telegram_user_id: userId,
        thread_id: topic.message_thread_id,
        first_name: firstName,
        last_name: lastName,
        username: username,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      {
        onConflict: 'telegram_user_id',
        ignoreDuplicates: false,
      }
    );

    if (upsertError) {
      console.error('Error upserting thread:', upsertError);
      // Even if DB fails, we have the topic - try to use it
    }

    // Send welcome message to the topic
    await bot.api.sendMessage(
      ADMIN_GROUP_ID,
      `🆕 *Новый диалог*\n\n` +
        `👤 ${escapeMarkdown(topicName)}\n` +
        `🆔 \`${userId}\`\n\n` +
        `_Ответьте в этом топике для связи с клиентом_`,
      {
        message_thread_id: topic.message_thread_id,
        parse_mode: 'MarkdownV2',
      }
    );

    return { threadId: topic.message_thread_id, isNew: true };
  } catch (error) {
    console.error('Error creating forum topic:', error);
    throw error;
  }
}

/**
 * Recreate thread if it was deleted
 */
async function recreateThread(
  bot: Bot,
  supabase: ReturnType<typeof getSupabaseAdmin>,
  userId: number,
  firstName: string,
  lastName?: string | null,
  username?: string | null
): Promise<number> {
  const topicName = getUserDisplayName(firstName, lastName, username);

  const topic = await bot.api.createForumTopic(ADMIN_GROUP_ID, topicName, {
    icon_color: 0xFFD67E, // Yellow - to indicate recreated
  });

  // Update DB with new thread_id
  const { error } = await supabase
    .from('telegram_threads')
    .update({
      thread_id: topic.message_thread_id,
      updated_at: new Date().toISOString(),
    })
    .eq('telegram_user_id', userId);

  if (error) {
    console.error('Error updating thread after recreation:', error);
  }

  // Notify about recreation
  await bot.api.sendMessage(
    ADMIN_GROUP_ID,
    `⚠️ *Топик был пересоздан*\n\n` +
      `👤 ${escapeMarkdown(topicName)}\n` +
      `_Предыдущий топик был удалён_`,
    {
      message_thread_id: topic.message_thread_id,
      parse_mode: 'MarkdownV2',
    }
  );

  return topic.message_thread_id;
}

/**
 * Escape special characters for MarkdownV2
 */
function escapeMarkdown(text: string): string {
  return text.replace(/[_*[\]()~`>#+=|{}.!\\-]/g, '\\$&');
}

/**
 * Normalize phone number - keep only digits
 * Examples: "+7 (999) 123-45-67" -> "79991234567"
 */
function normalizePhone(phone: string): string {
  return phone.replace(/\D/g, '');
}

/**
 * Forward message from user DM to forum topic
 */
async function forwardToForum(
  bot: Bot,
  supabase: ReturnType<typeof getSupabaseAdmin>,
  message: Message
): Promise<void> {
  const userId = message.from!.id;
  const firstName = message.from!.first_name;
  const lastName = message.from!.last_name;
  const username = message.from!.username;

  // Get or create thread
  let { threadId } = await getOrCreateThread(
    bot,
    supabase,
    userId,
    firstName,
    lastName,
    username
  );

  // Try to copy message to the forum topic
  const copyMessage = async (targetThreadId: number, retry = false): Promise<void> => {
    try {
      await bot.api.copyMessage(ADMIN_GROUP_ID, message.chat.id, message.message_id, {
        message_thread_id: targetThreadId,
      });
    } catch (error) {
      if (isThreadNotFoundError(error) && !retry) {
        // Thread was deleted, recreate it
        console.log(`Thread ${targetThreadId} not found, recreating for user ${userId}`);
        const newThreadId = await recreateThread(
          bot,
          supabase,
          userId,
          firstName,
          lastName,
          username
        );
        // Retry with new thread
        await copyMessage(newThreadId, true);
      } else {
        throw error;
      }
    }
  };

  await copyMessage(threadId);
}

/**
 * Forward reply from forum topic to user DM
 */
async function forwardToUser(
  bot: Bot,
  supabase: ReturnType<typeof getSupabaseAdmin>,
  message: Message
): Promise<void> {
  const threadId = message.message_thread_id;

  console.log(`[FORUM BOT] forwardToUser called, threadId: ${threadId}`);

  if (!threadId) {
    console.log('[FORUM BOT] Message not in a thread, ignoring');
    return;
  }

  // Find user by thread_id
  console.log(`[FORUM BOT] Looking up user for thread ${threadId}`);
  const { data: thread, error } = await supabase
    .from('telegram_threads')
    .select('telegram_user_id, first_name')
    .eq('thread_id', threadId)
    .single();

  console.log(`[FORUM BOT] DB lookup result:`, { thread, error });

  if (error || !thread) {
    console.log(`[FORUM BOT] No user found for thread ${threadId}, error:`, error);
    // React with 🤔 to indicate no user found
    try {
      await bot.api.setMessageReaction(message.chat.id, message.message_id, [
        { type: 'emoji', emoji: '🤔' },
      ]);
    } catch {
      // Ignore reaction errors
    }
    return;
  }

  try {
    // Copy admin's message to user's DM
    console.log(`[FORUM BOT] Sending message to user ${thread.telegram_user_id}`);
    await bot.api.copyMessage(thread.telegram_user_id, message.chat.id, message.message_id);
    console.log(`[FORUM BOT] Message sent successfully to user ${thread.telegram_user_id}`);

    // React with 👍 to confirm delivery
    try {
      await bot.api.setMessageReaction(message.chat.id, message.message_id, [
        { type: 'emoji', emoji: '👍' },
      ]);
    } catch {
      // Ignore reaction errors
    }
  } catch (error) {
    console.error(`Failed to send message to user ${thread.telegram_user_id}:`, error);

    // React with 👎 to indicate failure
    try {
      await bot.api.setMessageReaction(message.chat.id, message.message_id, [
        { type: 'emoji', emoji: '👎' },
      ]);
    } catch {
      // Ignore reaction errors
    }

    // Send error message in the thread
    let errorMessage = 'Неизвестная ошибка';
    if (error instanceof GrammyError) {
      if (error.description.includes('bot was blocked')) {
        errorMessage = 'Пользователь заблокировал бота';
      } else if (error.description.includes('chat not found')) {
        errorMessage = 'Чат с пользователем не найден';
      } else {
        errorMessage = error.description;
      }
    }

    await bot.api.sendMessage(
      message.chat.id,
      `⚠️ _Не удалось доставить сообщение:_\n${escapeMarkdown(errorMessage)}`,
      {
        message_thread_id: threadId,
        parse_mode: 'MarkdownV2',
      }
    );
  }
}

// ============================================
// BOT INITIALIZATION
// ============================================

const bot = new Bot(BOT_TOKEN);

// ============================================
// COMMAND HANDLERS (must be registered BEFORE general message handler)
// ============================================

// UUID validation regex
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Handle /start command with deep linking support
bot.command('start', async (ctx) => {
  if (ctx.chat.type !== 'private') return;

  const telegramUserId = ctx.from?.id;
  const telegramUsername = ctx.from?.username;
  const firstName = ctx.from?.first_name || 'User';
  const lastName = ctx.from?.last_name;

  // Get payload from /start command (e.g., /start abc-123-uuid)
  const payload = ctx.match?.toString().trim();

  console.log(`[FORUM BOT] /start command from user ${telegramUserId}, payload: ${payload || 'none'}`);

  const supabase = getSupabaseAdmin();

  // ============================================
  // DEEP LINKING: Link website account with Telegram
  // ============================================
  if (payload && UUID_REGEX.test(payload)) {
    const websiteUserId = payload; // This is auth_user_id from Supabase

    console.log(`[FORUM BOT] Deep link detected, linking user ${telegramUserId} to website user ${websiteUserId}`);

    try {
      // Find profile by auth_user_id
      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('id, full_name')
        .eq('auth_user_id', websiteUserId)
        .single();

      if (profileError || !profile) {
        console.error('[FORUM BOT] Profile not found for auth_user_id:', websiteUserId);
        await ctx.reply(
          '❌ Аккаунт не найден. Убедитесь, что вы зарегистрированы на сайте и попробуйте снова.',
          { reply_markup: { remove_keyboard: true } }
        );
        return;
      }

      // Update profile with telegram_user_id
      const { error: updateError } = await supabase
        .from('profiles')
        .update({
          telegram_user_id: telegramUserId,
          telegram_username: telegramUsername || null,
        })
        .eq('id', profile.id);

      if (updateError) {
        console.error('[FORUM BOT] Error updating profile:', updateError);
        await ctx.reply('❌ Ошибка при связывании аккаунтов. Попробуйте позже.');
        return;
      }

      // Create or update telegram_threads entry
      const { threadId } = await getOrCreateThread(
        bot,
        supabase,
        telegramUserId!,
        firstName,
        lastName,
        telegramUsername
      );

      // Update telegram_threads with profile link
      await supabase
        .from('telegram_threads')
        .update({
          profile_id: profile.id,
          updated_at: new Date().toISOString(),
        })
        .eq('telegram_user_id', telegramUserId);

      console.log(`[FORUM BOT] Successfully linked user ${telegramUserId} to profile ${profile.id}`);

      // Success message
      await ctx.reply(
        `✅ *Уведомления подключены\\!*\n\n` +
        `Привет, ${escapeMarkdown(profile.full_name || firstName)}\\!\n\n` +
        `Теперь вы будете получать уведомления о бронированиях прямо сюда\\.\n\n` +
        `📝 Также вы можете написать нам любой вопрос — мы ответим в ближайшее время\\.`,
        {
          parse_mode: 'MarkdownV2',
          reply_markup: { remove_keyboard: true },
        }
      );

      // Notify in forum topic
      await bot.api.sendMessage(
        ADMIN_GROUP_ID,
        `🔗 Пользователь связал аккаунт с сайтом\\!\n` +
        `👤 ${escapeMarkdown(profile.full_name || firstName)}`,
        {
          message_thread_id: threadId,
          parse_mode: 'MarkdownV2',
        }
      );

      return;
    } catch (error) {
      console.error('[FORUM BOT] Deep linking error:', error);
      await ctx.reply('❌ Произошла ошибка. Попробуйте позже.');
      return;
    }
  }

  // ============================================
  // REGULAR /start (no payload)
  // ============================================
  await ctx.reply(
    '👋 Привет! Я бот поддержки TbiliDog.\n\n' +
    '📝 Напишите ваш вопрос, и мы ответим вам в ближайшее время.\n\n' +
    '💡 Чтобы получать уведомления о бронированиях, подключите Telegram в личном кабинете на сайте.\n\n' +
    '🐕 Для бронирования посетите наш сайт: tbilidog.vercel.app',
    {
      reply_markup: { remove_keyboard: true },
    }
  );
});

// Handle /phone command to request phone sharing
bot.command('phone', async (ctx) => {
  if (ctx.chat.type !== 'private') return;

  console.log(`[FORUM BOT] /phone command from user ${ctx.from?.id}`);

  await ctx.reply(
    '📱 Поделитесь номером телефона, чтобы получать уведомления о бронированиях в этот чат:',
    {
      reply_markup: {
        keyboard: [
          [{ text: '📱 Поделиться номером телефона', request_contact: true }],
        ],
        resize_keyboard: true,
        one_time_keyboard: true,
      },
    }
  );
});

// ============================================
// ADMIN PANEL COMMANDS
// ============================================

// Admin menu button texts (for backward compatibility with text input)
const ADMIN_BTN_BOOKINGS = '🎛 Управление бронями';
const ADMIN_BTN_STATS = '📊 Статистика';
const ADMIN_BTN_EXPORT = '📉 Скачать Отчет';

// Inline button callback data
const ADMIN_CB_BOOKINGS = 'adm_menu_bookings';
const ADMIN_CB_STATS = 'adm_menu_stats';
const ADMIN_CB_EXPORT = 'adm_menu_export';

// Check if message is from admin group
function isAdminGroup(chatId: number): boolean {
  return chatId === ADMIN_GROUP_ID;
}

/**
 * Get admin panel inline keyboard
 */
function getAdminPanelKeyboard() {
  return {
    inline_keyboard: [
      [{ text: ADMIN_BTN_BOOKINGS, callback_data: ADMIN_CB_BOOKINGS }],
      [
        { text: ADMIN_BTN_STATS, callback_data: ADMIN_CB_STATS },
        { text: ADMIN_BTN_EXPORT, callback_data: ADMIN_CB_EXPORT },
      ],
    ],
  };
}

// Handle /admin command - show INLINE keyboard in control thread
bot.command('admin', async (ctx) => {
  const chatId = ctx.chat.id;
  const threadId = getAdminThreadId(); // Always use control thread

  // Only work in admin group
  if (!isAdminGroup(chatId)) {
    console.log(`[ADMIN] /admin command ignored, not admin group: ${chatId}`);
    return;
  }

  console.log(`[ADMIN] /admin command, sending inline menu to control thread: ${threadId}`);

  // Use INLINE keyboard - it will be attached to this specific message in the control thread
  await bot.api.sendMessage(
    ADMIN_GROUP_ID,
    '🛠 *Панель администратора*\n\nВыберите действие:',
    {
      parse_mode: 'MarkdownV2',
      message_thread_id: threadId,
      reply_markup: getAdminPanelKeyboard(),
    }
  );
});

// Handle admin text buttons (Reply Keyboard)
bot.hears(ADMIN_BTN_BOOKINGS, async (ctx) => {
  const chatId = ctx.chat.id;
  const threadId = getAdminThreadId(); // Always use control thread

  if (!isAdminGroup(chatId)) return;

  console.log(`[ADMIN] Bookings management requested, sending to thread: ${threadId}`);

  const supabase = getSupabaseAdmin();

  try {
    // Get active (future) bookings
    const today = format(new Date(), 'yyyy-MM-dd');
    const { data: bookings, error } = await supabase
      .from('bookings')
      .select(`
        id,
        start_date,
        end_date,
        status,
        profiles:user_id (full_name),
        pets:pet_id (name)
      `)
      .gte('end_date', today)
      .in('status', ['pending', 'confirmed'])
      .order('start_date', { ascending: true })
      .limit(20);

    if (error) {
      console.error('[ADMIN] Error fetching bookings:', error);
      await bot.api.sendMessage(ADMIN_GROUP_ID, '❌ Ошибка при загрузке бронирований', {
        message_thread_id: threadId,
      });
      return;
    }

    if (!bookings || bookings.length === 0) {
      await bot.api.sendMessage(ADMIN_GROUP_ID, '📭 Нет активных бронирований', {
        message_thread_id: threadId,
      });
      return;
    }

    // Create inline keyboard with bookings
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

    await bot.api.sendMessage(ADMIN_GROUP_ID, '📋 *Активные бронирования:*', {
      parse_mode: 'MarkdownV2',
      message_thread_id: threadId,
      reply_markup: { inline_keyboard: buttons },
    });
  } catch (error) {
    console.error('[ADMIN] Bookings error:', error);
    await bot.api.sendMessage(ADMIN_GROUP_ID, '❌ Ошибка при загрузке', {
      message_thread_id: threadId,
    });
  }
});

// Handle statistics button
bot.hears(ADMIN_BTN_STATS, async (ctx) => {
  const chatId = ctx.chat.id;
  const threadId = getAdminThreadId(); // Always use control thread

  if (!isAdminGroup(chatId)) return;

  console.log(`[ADMIN] Statistics requested, sending to thread: ${threadId}`);

  const supabase = getSupabaseAdmin();

  try {
    const now = new Date();
    const monthStart = format(startOfMonth(now), 'yyyy-MM-dd');
    const monthEnd = format(endOfMonth(now), 'yyyy-MM-dd');

    // Get bookings for current month
    const { data: bookings } = await supabase
      .from('bookings')
      .select('id, status, start_date, end_date, total_price')
      .gte('created_at', monthStart + 'T00:00:00')
      .lte('created_at', monthEnd + 'T23:59:59');

    // Get new clients this month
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

    // Calculate load factor (days with full capacity)
    const MAX_CAPACITY = 3;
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
      `📊 *Статистика за ${escapeMarkdown(monthName)}*\n\n` +
      `👥 Новых клиентов: *${newClients || 0}*\n` +
      `📅 Всего бронирований: *${totalBookings}*\n` +
      `✅ Подтверждено: *${confirmed}*\n` +
      `❌ Отменено: *${cancelled}* \\(${cancelRate}%\\)\n` +
      `💰 Выручка: *${revenue} GEL*\n` +
      `📈 Загрузка: *${loadFactor}%* \\(${fullDays} полных дней\\)`;

    await bot.api.sendMessage(ADMIN_GROUP_ID, statsMessage, {
      parse_mode: 'MarkdownV2',
      message_thread_id: threadId,
    });
  } catch (error) {
    console.error('[ADMIN] Stats error:', error);
    await bot.api.sendMessage(ADMIN_GROUP_ID, '❌ Ошибка при расчете статистики', {
      message_thread_id: threadId,
    });
  }
});

// Handle export button
bot.hears(ADMIN_BTN_EXPORT, async (ctx) => {
  const chatId = ctx.chat.id;
  const threadId = getAdminThreadId(); // Always use control thread

  if (!isAdminGroup(chatId)) return;

  console.log(`[ADMIN] Excel export requested, sending to thread: ${threadId}`);

  const supabase = getSupabaseAdmin();

  try {
    // Fetch all data
    const { data: bookings } = await supabase
      .from('bookings')
      .select(`
        id,
        created_at,
        start_date,
        end_date,
        status,
        total_price,
        service_type,
        user_id,
        profiles:user_id (full_name, phone),
        pets:pet_id (name)
      `)
      .order('created_at', { ascending: false });

    if (!bookings || bookings.length === 0) {
      await bot.api.sendMessage(ADMIN_GROUP_ID, '📭 Нет данных для экспорта', { message_thread_id: threadId });
      return;
    }

    // ========== Sheet 1: KPI ==========
    const now = new Date();
    const monthStart = format(startOfMonth(now), 'yyyy-MM-dd');

    const thisMonthBookings = bookings.filter(b =>
      b.created_at >= monthStart + 'T00:00:00'
    );

    const totalRevenue = bookings
      .filter(b => b.status === 'confirmed' || b.status === 'completed')
      .reduce((sum, b) => sum + (b.total_price || 0), 0);

    const thisMonthRevenue = thisMonthBookings
      .filter(b => b.status === 'confirmed' || b.status === 'completed')
      .reduce((sum, b) => sum + (b.total_price || 0), 0);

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

    // ========== Sheet 2: Clients Rank ==========
    const clientStats = new Map<string, {
      name: string;
      phone: string;
      visits: number;
      cancellations: number;
      lastVisit: string;
    }>();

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
      ...Array.from(clientStats.values())
        .sort((a, b) => b.visits - a.visits)
        .map(c => [c.name, c.phone, c.visits, c.cancellations, c.lastVisit]),
    ];

    // ========== Sheet 3: Log ==========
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

    // Create workbook
    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.aoa_to_sheet(kpiData);
    const ws2 = XLSX.utils.aoa_to_sheet(clientsData);
    const ws3 = XLSX.utils.aoa_to_sheet(logData);

    XLSX.utils.book_append_sheet(wb, ws1, 'KPI');
    XLSX.utils.book_append_sheet(wb, ws2, 'Clients Rank');
    XLSX.utils.book_append_sheet(wb, ws3, 'Log');

    // Generate buffer
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

    // Send document
    const fileName = `TbiliDog_Report_${format(now, 'yyyy-MM-dd')}.xlsx`;

    await bot.api.sendDocument(
      ADMIN_GROUP_ID,
      new InputFile(Buffer.from(buffer), fileName),
      {
        caption: `📊 Отчет за ${format(now, 'dd.MM.yyyy')}`,
        message_thread_id: threadId,
      }
    );

    console.log(`[ADMIN] Excel report sent: ${fileName}`);
  } catch (error) {
    console.error('[ADMIN] Export error:', error);
    await bot.api.sendMessage(ADMIN_GROUP_ID, '❌ Ошибка при генерации отчета', {
      message_thread_id: threadId,
    });
  }
});

// ============================================
// UNIFIED CALLBACK QUERY ROUTER
// All callback_query handling in one place for reliability
// ============================================

bot.on('callback_query:data', async (ctx) => {
  const data = ctx.callbackQuery.data;
  const supabase = getSupabaseAdmin();
  const threadId = getAdminThreadId();

  console.log(`[CALLBACK] Received:`, {
    data,
    chatId: ctx.chat?.id,
    from: ctx.from?.id,
    messageId: ctx.callbackQuery.message?.message_id,
  });

  try {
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
        await bot.api.sendMessage(ADMIN_GROUP_ID, '❌ Ошибка при загрузке бронирований', {
          message_thread_id: threadId,
        });
        return;
      }

      if (!bookings || bookings.length === 0) {
        await bot.api.sendMessage(ADMIN_GROUP_ID, '📭 Нет активных бронирований', {
          message_thread_id: threadId,
        });
        return;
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

      await bot.api.sendMessage(ADMIN_GROUP_ID, '📋 <b>Активные бронирования:</b>', {
        parse_mode: 'HTML',
        message_thread_id: threadId,
        reply_markup: { inline_keyboard: buttons },
      });
      return;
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

      const MAX_CAPACITY = 3;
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

      await bot.api.sendMessage(ADMIN_GROUP_ID, statsMessage, {
        parse_mode: 'HTML',
        message_thread_id: threadId,
        reply_markup: { inline_keyboard: [[{ text: '🔙 Меню', callback_data: 'adm_menu_back' }]] },
      });
      return;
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
        .order('created_at', { ascending: false });

      if (!bookings || bookings.length === 0) {
        await bot.api.sendMessage(ADMIN_GROUP_ID, '📭 Нет данных для экспорта', { message_thread_id: threadId });
        return;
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

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(kpiData), 'KPI');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(clientsData), 'Clients Rank');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(logData), 'Log');

      const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
      const fileName = `TbiliDog_Report_${format(now, 'yyyy-MM-dd')}.xlsx`;

      await bot.api.sendDocument(ADMIN_GROUP_ID, new InputFile(Buffer.from(buffer), fileName), {
        caption: `📊 Отчет за ${format(now, 'dd.MM.yyyy')}`,
        message_thread_id: threadId,
      });

      console.log(`[CALLBACK] Excel report sent: ${fileName}`);
      return;
    }

    // ========================================
    // ADMIN MENU: Back to main menu
    // ========================================
    if (data === 'adm_menu_back') {
      console.log(`[CALLBACK] Admin menu: back`);
      await ctx.answerCallbackQuery();

      await bot.api.sendMessage(ADMIN_GROUP_ID, '🛠 <b>Панель администратора</b>\n\nВыберите действие:', {
        parse_mode: 'HTML',
        message_thread_id: threadId,
        reply_markup: getAdminPanelKeyboard(),
      });
      return;
    }

    // ========================================
    // ADMIN PANEL: View booking details
    // ========================================
    if (data.startsWith('adm_book_')) {
      const bookingId = data.replace('adm_book_', '');
      console.log(`[CALLBACK] Admin view booking: ${bookingId}`);

      if (!bookingId) {
        await ctx.answerCallbackQuery({ text: '❌ ID не найден', show_alert: true });
        return;
      }

      await ctx.answerCallbackQuery({ text: '📋 Загрузка...' });

      const { data: booking, error } = await supabase
        .from('bookings')
        .select(`
          id, start_date, end_date, status, total_price, service_type, notes,
          profiles:user_id (full_name, phone),
          pets:pet_id (name, breed)
        `)
        .eq('id', bookingId)
        .single();

      if (error || !booking) {
        console.error('[CALLBACK] Booking not found:', error);
        await ctx.reply('❌ Бронь не найдена');
        return;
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
        `👤 <b>Клиент:</b> ${profile?.full_name || 'Unknown'}\n` +
        `📱 <b>Телефон:</b> ${phoneDisplay}\n` +
        `🐕 <b>Питомец:</b> ${pet?.name || '-'} (${pet?.breed || 'порода не указана'})\n` +
        `📅 <b>Даты:</b> ${format(parseISO(booking.start_date), 'dd.MM.yyyy')} — ${format(parseISO(booking.end_date), 'dd.MM.yyyy')}\n` +
        `🛎 <b>Услуга:</b> ${booking.service_type}\n` +
        `💰 <b>Сумма:</b> ${booking.total_price} GEL\n` +
        `📊 <b>Статус:</b> ${statusText[booking.status] || booking.status}\n` +
        (booking.notes ? `\n💬 <b>Заметки:</b> ${booking.notes}` : '');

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
      return;
    }

    // ========================================
    // ADMIN PANEL: Confirm booking
    // ========================================
    if (data.startsWith('adm_confirm_')) {
      const bookingId = data.replace('adm_confirm_', '');
      console.log(`[CALLBACK] Admin confirm booking: ${bookingId}`);

      await ctx.answerCallbackQuery({ text: '⏳ Подтверждаем...' });

      const { error } = await supabase
        .from('bookings')
        .update({ status: 'confirmed' })
        .eq('id', bookingId);

      if (error) {
        await ctx.reply('❌ Ошибка при подтверждении');
        return;
      }

      await ctx.editMessageText('✅ <b>Бронирование подтверждено!</b>', {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '🔙 Назад к списку', callback_data: 'adm_back_list' }]],
        },
      });

      console.log(`[CALLBACK] Booking ${bookingId} confirmed`);
      return;
    }

    // ========================================
    // ADMIN PANEL: Cancel/Reject booking
    // ========================================
    if (data.startsWith('adm_cancel_')) {
      const bookingId = data.replace('adm_cancel_', '');
      console.log(`[CALLBACK] Admin cancel booking: ${bookingId}`);

      await ctx.answerCallbackQuery({ text: '⏳ Отменяем...' });

      const { error } = await supabase
        .from('bookings')
        .update({ status: 'cancelled' })
        .eq('id', bookingId);

      if (error) {
        await ctx.reply('❌ Ошибка при отмене');
        return;
      }

      await ctx.editMessageText('🚫 <b>Бронирование отменено</b>', {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '🔙 Назад к списку', callback_data: 'adm_back_list' }]],
        },
      });

      console.log(`[CALLBACK] Booking ${bookingId} cancelled`);
      return;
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
        return;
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
      return;
    }

    // ========================================
    // BOOKING NOTIFICATIONS: Confirm
    // ========================================
    if (data.startsWith('confirm_')) {
      const bookingId = data.replace('confirm_', '');
      console.log(`[CALLBACK] Confirm booking notification: ${bookingId}`);

      await ctx.answerCallbackQuery({ text: '⏳ Подтверждаем...' });

      const { error } = await supabase
        .from('bookings')
        .update({ status: 'confirmed' })
        .eq('id', bookingId);

      if (error) {
        await ctx.reply('❌ Ошибка: заказ не найден');
        return;
      }

      const originalText = ctx.callbackQuery.message?.text || 'Заказ';
      try {
        await ctx.editMessageText(originalText + '\n\n✅ ЗАКАЗ ПОДТВЕРЖДЁН', {
          reply_markup: undefined,
        });
      } catch {
        await ctx.reply('✅ Заказ подтверждён!', {
          message_thread_id: ctx.callbackQuery.message?.message_thread_id,
        });
      }

      console.log(`[CALLBACK] Booking ${bookingId} confirmed via notification`);
      return;
    }

    // ========================================
    // BOOKING NOTIFICATIONS: Reject
    // ========================================
    if (data.startsWith('reject_')) {
      const bookingId = data.replace('reject_', '');
      console.log(`[CALLBACK] Reject booking notification: ${bookingId}`);

      await ctx.answerCallbackQuery({ text: '⏳ Отклоняем...' });

      const { error } = await supabase
        .from('bookings')
        .update({ status: 'rejected' })
        .eq('id', bookingId);

      if (error) {
        await ctx.reply('❌ Ошибка: заказ не найден');
        return;
      }

      const originalText = ctx.callbackQuery.message?.text || 'Заказ';
      try {
        await ctx.editMessageText(originalText + '\n\n❌ ЗАКАЗ ОТКЛОНЁН', {
          reply_markup: undefined,
        });
      } catch {
        await ctx.reply('❌ Заказ отклонён', {
          message_thread_id: ctx.callbackQuery.message?.message_thread_id,
        });
      }

      console.log(`[CALLBACK] Booking ${bookingId} rejected via notification`);
      return;
    }

    // ========================================
    // BOOKING NOTIFICATIONS: Contact
    // ========================================
    if (data.startsWith('contact_')) {
      const bookingId = data.replace('contact_', '');
      const threadId = ctx.callbackQuery.message?.message_thread_id;
      console.log(`[CALLBACK] Contact for booking: ${bookingId}`);

      await ctx.answerCallbackQuery({ text: '📞 Загружаем...' });

      const { data: booking, error } = await supabase
        .from('bookings')
        .select(`id, profiles:user_id (full_name, phone)`)
        .eq('id', bookingId)
        .single();

      if (error || !booking) {
        await ctx.reply('❌ Заказ не найден', { message_thread_id: threadId });
        return;
      }

      const profile = booking.profiles as unknown as { full_name: string; phone: string } | null;
      const clientPhone = profile?.phone || 'Не указан';
      const phoneLink = clientPhone !== 'Не указан'
        ? `<a href="tel:${clientPhone.replace(/\s/g, '')}">${clientPhone}</a>`
        : clientPhone;

      await ctx.api.sendMessage(ctx.chat!.id,
        `📞 <b>Контакт клиента</b>\n\n` +
        `👤 <b>Имя:</b> ${profile?.full_name || 'Клиент'}\n` +
        `📱 <b>Телефон:</b> ${phoneLink}`,
        { parse_mode: 'HTML', message_thread_id: threadId }
      );

      console.log(`[CALLBACK] Contact sent for booking ${bookingId}`);
      return;
    }

    // ========================================
    // UNKNOWN CALLBACK
    // ========================================
    console.warn(`[CALLBACK] Unknown callback: ${data}`);
    await ctx.answerCallbackQuery({ text: '⚠️ Неизвестная команда' });

  } catch (error) {
    console.error(`[CALLBACK] Error processing ${data}:`, error);
    try {
      await ctx.answerCallbackQuery({ text: '❌ Ошибка', show_alert: true });
    } catch {
      // Ignore if already answered
    }
  }
});

// Handle contact sharing (phone number)
bot.on('message:contact', async (ctx) => {
  if (ctx.chat.type !== 'private') return;

  const contact = ctx.message.contact;
  const userId = ctx.from?.id;

  console.log(`[FORUM BOT] Contact received from user ${userId}`);

  // Verify the contact is from the same user (security)
  if (!contact || !userId || contact.user_id !== userId) {
    await ctx.reply('❌ Пожалуйста, поделитесь своим собственным номером телефона.');
    return;
  }

  const rawPhone = contact.phone_number;
  const phone = normalizePhone(rawPhone); // Keep only digits
  const supabase = getSupabaseAdmin();

  try {
    // Update telegram_threads with normalized phone
    const { error } = await supabase
      .from('telegram_threads')
      .update({
        phone: phone,
        updated_at: new Date().toISOString(),
      })
      .eq('telegram_user_id', userId);

    if (error) {
      // Thread might not exist yet, create it
      console.log('[FORUM BOT] Thread not found for phone update, creating...');

      const firstName = ctx.from?.first_name || 'User';
      const lastName = ctx.from?.last_name;
      const username = ctx.from?.username;

      // Get or create thread first
      await getOrCreateThread(bot, supabase, userId, firstName, lastName, username);

      // Now update with phone
      await supabase
        .from('telegram_threads')
        .update({
          phone: phone,
          updated_at: new Date().toISOString(),
        })
        .eq('telegram_user_id', userId);
    }

    console.log(`[FORUM BOT] Phone saved for user ${userId}: ${phone} (raw: ${rawPhone})`);

    await ctx.reply(
      '✅ Спасибо! Номер телефона сохранён.\n\n' +
      'Теперь уведомления о ваших бронированиях будут приходить прямо в этот чат.',
      {
        reply_markup: { remove_keyboard: true },
      }
    );

    // Notify in forum topic about phone linking
    const { data: thread } = await supabase
      .from('telegram_threads')
      .select('thread_id')
      .eq('telegram_user_id', userId)
      .single();

    if (thread) {
      await bot.api.sendMessage(
        ADMIN_GROUP_ID,
        `📱 Пользователь привязал телефон: \`${escapeMarkdown(rawPhone)}\``,
        {
          message_thread_id: thread.thread_id,
          parse_mode: 'MarkdownV2',
        }
      );
    }
  } catch (error) {
    console.error('[FORUM BOT] Error saving phone:', error);
    await ctx.reply('❌ Произошла ошибка при сохранении номера. Попробуйте позже.');
  }
});
// ============================================
// GENERAL MESSAGE HANDLER (must be AFTER specific handlers)
// ============================================

// Handle ALL other messages
bot.on('message', async (ctx) => {
  const supabase = getSupabaseAdmin();
  const message = ctx.message;
  const chatId = ctx.chat.id;
  const chatType = ctx.chat.type;

  // Log every incoming message for debugging
  console.log(`[FORUM BOT] Received message:`, {
    chatId,
    chatType,
    expectedGroupId: ADMIN_GROUP_ID,
    isMatch: chatId === ADMIN_GROUP_ID,
    messageThreadId: message.message_thread_id,
    fromBot: message.from?.is_bot,
    text: message.text?.slice(0, 50),
  });

  try {
    // Private chat = user messaging the bot
    if (chatType === 'private') {
      // Skip commands - they are handled by dedicated handlers
      if (message.text?.startsWith('/')) {
        console.log(`[FORUM BOT] Skipping command in private chat: ${message.text}`);
        return;
      }

      // Skip contact messages - handled by message:contact handler
      if (message.contact) {
        console.log(`[FORUM BOT] Skipping contact message, handled separately`);
        return;
      }

      console.log(`[FORUM BOT] Processing private message from user ${message.from?.id}`);
      await forwardToForum(bot, supabase, message);
      return;
    }

    // Supergroup = admin replying in forum (compare as numbers)
    if ((chatType === 'supergroup' || chatType === 'group') && chatId === ADMIN_GROUP_ID) {
      console.log(`[FORUM BOT] Message in admin group, thread: ${message.message_thread_id}`, {
        fromId: message.from?.id,
        fromIsBot: message.from?.is_bot,
        senderChat: message.sender_chat?.id,
        botId: BOT_ID,
      });

      // ONLY ignore messages from THIS bot (prevent infinite loops)
      // This allows: anonymous admins, other bots, regular admins
      const senderId = message.from?.id || message.sender_chat?.id;
      if (senderId === BOT_ID) {
        console.log(`[FORUM BOT] Ignoring own bot message (ID: ${BOT_ID})`);
        return;
      }

      // Ignore service messages (topic created/closed/reopened)
      if (message.forum_topic_created || message.forum_topic_closed || message.forum_topic_reopened) {
        console.log(`[FORUM BOT] Ignoring service message`);
        return;
      }

      // Only process messages in topics (with thread_id)
      if (!message.message_thread_id) {
        console.log(`[FORUM BOT] Message not in a topic, ignoring`);
        return;
      }

      console.log(`[FORUM BOT] Forwarding admin reply from thread ${message.message_thread_id}, sender: ${senderId}`);
      await forwardToUser(bot, supabase, message);
      return;
    }

    // Log unhandled cases
    console.log(`[FORUM BOT] Unhandled message - chatType: ${chatType}, chatId: ${chatId}, expected: ${ADMIN_GROUP_ID}`);

  } catch (error) {
    console.error('[FORUM BOT] Error handling message:', error);

    // Try to notify about the error
    if (chatType === 'private') {
      try {
        await ctx.reply('❌ Произошла ошибка при обработке сообщения. Попробуйте позже.');
      } catch {
        // Ignore
      }
    }
  }
});

// Error handler
bot.catch((err) => {
  const ctx = err.ctx;
  console.error(`Error while handling update ${ctx.update.update_id}:`);

  const e = err.error;
  if (e instanceof GrammyError) {
    console.error('Error in request:', e.description);
  } else if (e instanceof HttpError) {
    console.error('Could not contact Telegram:', e);
  } else {
    console.error('Unknown error:', e);
  }
});

// ============================================
// WEBHOOK HANDLER
// ============================================

const handleUpdate = webhookCallback(bot, 'std/http');

export async function POST(request: NextRequest) {
  try {
    // Clone request to read body for logging (since body can only be read once)
    const clonedRequest = request.clone();
    const body = await clonedRequest.json();

    // Log incoming update type
    const updateType = body.message ? 'message' :
                       body.callback_query ? 'callback_query' :
                       body.edited_message ? 'edited_message' :
                       'unknown';

    console.log(`[WEBHOOK] Incoming update:`, {
      update_id: body.update_id,
      type: updateType,
      callback_data: body.callback_query?.data,
      message_text: body.message?.text?.slice(0, 30),
      from_id: body.callback_query?.from?.id || body.message?.from?.id,
      chat_id: body.callback_query?.message?.chat?.id || body.message?.chat?.id,
    });

    return await handleUpdate(request);
  } catch (error) {
    console.error('[WEBHOOK] Error:', error);
    // Always return 200 to prevent Telegram from retrying
    return NextResponse.json({ ok: true });
  }
}

export async function GET() {
  // Debug endpoint to verify configuration
  const supabase = getSupabaseAdmin();

  // Get thread count from DB
  let threadCount = 0;
  try {
    const { count } = await supabase
      .from('telegram_threads')
      .select('*', { count: 'exact', head: true });
    threadCount = count || 0;
  } catch {
    // Ignore
  }

  return NextResponse.json({
    status: 'TbiliDog Forum Bot Webhook is active',
    timestamp: new Date().toISOString(),
    config: {
      botToken: BOT_TOKEN ? `${BOT_TOKEN.slice(0, 10)}...` : 'MISSING',
      botId: BOT_ID,
      adminGroupId: ADMIN_GROUP_ID,
      adminGroupIdRaw: ADMIN_GROUP_ID_RAW,
      adminGroupIdValid: !isNaN(ADMIN_GROUP_ID) && ADMIN_GROUP_ID !== 0,
    },
    database: {
      threadsCount: threadCount,
    },
  });
}
