// ============================================
// Telegram Forum Bot Webhook Handler
// Bridges private messages with forum topics
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { Bot, webhookCallback, GrammyError, HttpError, InputFile } from 'grammy';
import type { Message } from 'grammy/types';
import ExcelJS from 'exceljs';
import { LRUCache } from 'lru-cache';
import { alertAdmin } from '@/lib/alert';
import { getBotToken } from '@/lib/bot-token';
import {
  format,
  startOfMonth,
  endOfMonth,
  eachDayOfInterval,
  parseISO,
} from 'date-fns';
import { notifyClientBookingStatus } from '@/lib/telegram-notify';
import { REJECT_REASON_BUTTONS, reasonFromCode } from '@/lib/booking-reasons';
import { firstMessageReply } from '@/lib/bot-texts';
import { reportWaitingOnFullDays } from '@/lib/full-days';

// ============================================
// RATE LIMITING
// Prevents spam attacks (max 20 requests per minute per user)
// ============================================
const rateLimitCache = new LRUCache<string, number[]>({
  max: 10000, // Max 10k users tracked
  ttl: 60000, // 1 minute TTL
});

const RATE_LIMIT_MAX = 20; // Max requests per window
const RATE_LIMIT_WINDOW = 60000; // 1 minute window

function isRateLimited(userId: string): boolean {
  const now = Date.now();
  const timestamps = rateLimitCache.get(userId) || [];

  // Filter out old timestamps
  const recentTimestamps = timestamps.filter(ts => now - ts < RATE_LIMIT_WINDOW);

  if (recentTimestamps.length >= RATE_LIMIT_MAX) {
    return true;
  }

  // Add current timestamp
  recentTimestamps.push(now);
  rateLimitCache.set(userId, recentTimestamps);
  return false;
}

// ============================================
// CONFIGURATION
// ============================================

// Startup check only: the live token comes from getBotToken() (DB, replaceable
// from /admin, with this env value as fallback).
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const ADMIN_GROUP_ID_RAW = process.env.TELEGRAM_ADMIN_GROUP_ID || '';
// Parse and normalize the group ID (handle potential spaces, ensure it's a number)
const ADMIN_GROUP_ID = parseInt(ADMIN_GROUP_ID_RAW.trim(), 10);

// Admin control thread ID (for "Управление" topic)
// Set this to the thread_id of your control topic, or 0 to use current thread
const ADMIN_CONTROL_THREAD_ID = parseInt(process.env.TELEGRAM_ADMIN_CONTROL_THREAD_ID || '0', 10);

// Webhook secret token for verification (set when calling setWebhook)
const WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET || '';

// Extract bot's own ID from token (format: "123456789:ABC...")

// Validate required env vars (only log on server start, not on every request)
if (!BOT_TOKEN) {
  console.warn('[FORUM BOT] TELEGRAM_BOT_TOKEN env is not set (ok if the token is stored via /admin)');
}
if (!ADMIN_GROUP_ID_RAW || isNaN(ADMIN_GROUP_ID)) {
  console.error('[FORUM BOT] TELEGRAM_ADMIN_GROUP_ID is not set or invalid');
}
if (!WEBHOOK_SECRET) {
  console.warn('[FORUM BOT] TELEGRAM_WEBHOOK_SECRET is not set - webhook verification disabled!');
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
 * Escape characters for HTML parse_mode. Used for untrusted input such as
 * public lead data (the lead form is submitted without authentication).
 */
function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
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
 *
 * Two modes:
 * 1. User HAS a thread -> copyMessage to their personal thread
 * 2. User has NO thread -> open a personal topic keyed by Telegram user id and
 *    copy the message there (fallback: forward to General if the topic can't be created)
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

  // Check if user already has a thread
  const { data: existing } = await supabase
    .from('telegram_threads')
    .select('thread_id')
    .eq('telegram_user_id', userId)
    .single();

  // ========================================
  // SCENARIO A: User HAS a thread -> copyMessage to their topic
  // ========================================
  if (existing?.thread_id) {
    console.log(`[FORUM BOT] User ${userId} has thread ${existing.thread_id}, using copyMessage`);

    const copyToThread = async (targetThreadId: number, retry = false): Promise<void> => {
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
          await copyToThread(newThreadId, true);
        } else {
          throw error;
        }
      }
    };

    await copyToThread(existing.thread_id);
    return;
  }

  // ========================================
  // SCENARIO B: first message from this Telegram user -> open a personal topic
  // ========================================
  // The update already carries the sender's Telegram id, which is all we need
  // to reply later: no phone, no website account, no linking required.
  // Previously such messages were only forwarded to General, and an admin
  // reply reached the user only as a Reply to that forward AND only if the user
  // allowed linking forwards to their account (many hide it -> "Ответ невозможен").
  try {
    const { threadId } = await getOrCreateThread(
      bot,
      supabase,
      userId,
      firstName,
      lastName,
      username
    );
    console.log(`[FORUM BOT] Opened topic ${threadId} for new user ${userId}`);
    await bot.api.copyMessage(ADMIN_GROUP_ID, message.chat.id, message.message_id, {
      message_thread_id: threadId,
    });
    // One-time acknowledgement so the person is not left in silence. Never
    // allowed to break the forwarding itself.
    try {
      await bot.api.sendMessage(message.chat.id, firstMessageReply(message.from?.language_code));
    } catch (ackError) {
      console.error(`[FORUM BOT] Could not send the first-message acknowledgement to ${userId}:`, ackError);
    }
    return;
  } catch (error) {
    // Topic creation can fail if the bot lost the "Manage topics" right.
    // Fall back to the old behaviour so the message is not lost.
    console.error(`[FORUM BOT] Could not open a topic for ${userId}, forwarding to General:`, error);
    await alertAdmin('bot/create-topic', error, { telegramUserId: userId });
  }

  await bot.api.forwardMessage(ADMIN_GROUP_ID, message.chat.id, message.message_id);
}

/**
 * Forward reply from forum topic to user DM
 *
 * Two modes:
 * 1. Message in a personal thread -> find user by thread_id in DB
 * 2. Reply to forwarded message in General -> extract user_id from reply_to_message.forward_from
 */
async function forwardToUser(
  bot: Bot,
  supabase: ReturnType<typeof getSupabaseAdmin>,
  message: Message
): Promise<void> {
  const threadId = message.message_thread_id;
  const replyToMessage = message.reply_to_message;

  console.log(`[FORUM BOT] forwardToUser called, threadId: ${threadId}, hasReply: ${!!replyToMessage}`);

  let targetUserId: number | null = null;
  let targetUserName = 'Unknown';

  // ========================================
  // SCENARIO A: Message in a personal thread -> find user by thread_id
  // ========================================
  if (threadId) {
    console.log(`[FORUM BOT] Looking up user for thread ${threadId}`);
    const { data: thread, error } = await supabase
      .from('telegram_threads')
      .select('telegram_user_id, first_name')
      .eq('thread_id', threadId)
      .single();

    console.log(`[FORUM BOT] DB lookup result:`, { thread, error });

    if (thread) {
      targetUserId = thread.telegram_user_id;
      targetUserName = thread.first_name;
    }
  }

  // ========================================
  // SCENARIO B: Reply to forwarded message in General topic
  // Check reply_to_message.forward_origin for user info
  // MessageOrigin types: user, hidden_user, chat, channel
  // ========================================
  if (!targetUserId && replyToMessage) {
    // Check if this is a reply to a forwarded message
    const forwardOrigin = replyToMessage.forward_origin;

    console.log(`[FORUM BOT] Checking reply_to_message forward_origin:`, forwardOrigin);

    if (forwardOrigin) {
      if (forwardOrigin.type === 'user') {
        // User has open privacy settings - we can see their ID
        targetUserId = forwardOrigin.sender_user.id;
        targetUserName = forwardOrigin.sender_user.first_name;
        console.log(`[FORUM BOT] Found user from forward_origin: ${targetUserId} (${targetUserName})`);
      } else if (forwardOrigin.type === 'hidden_user') {
        // User has hidden forward - we only have their name, can't reply
        const hiddenName = forwardOrigin.sender_user_name;
        console.log(`[FORUM BOT] User has hidden forward, only name available: ${hiddenName}`);

        try {
          await bot.api.setMessageReaction(message.chat.id, message.message_id, [
            { type: 'emoji', emoji: '🙈' },
          ]);
        } catch {
          // Ignore
        }

        await bot.api.sendMessage(
          message.chat.id,
          `⚠️ _Пользователь скрыл свои данные при пересылке\\. Ответ невозможен\\._\n\n` +
          `_Имя: ${escapeMarkdown(hiddenName)}_`,
          {
            message_thread_id: threadId,
            parse_mode: 'MarkdownV2',
            reply_to_message_id: message.message_id,
          }
        );
        return;
      }
      // For 'chat' and 'channel' types, we can't reply to a user
    }
  }

  // ========================================
  // No user found - show error
  // ========================================
  if (!targetUserId) {
    console.log(`[FORUM BOT] No target user found`);
    try {
      await bot.api.setMessageReaction(message.chat.id, message.message_id, [
        { type: 'emoji', emoji: '🤔' },
      ]);
    } catch {
      // Ignore reaction errors
    }
    return;
  }

  // ========================================
  // Send message to user
  // ========================================
  try {
    console.log(`[FORUM BOT] Sending message to user ${targetUserId}`);
    await bot.api.copyMessage(targetUserId, message.chat.id, message.message_id);
    console.log(`[FORUM BOT] Message sent successfully to user ${targetUserId}`);

    // React with 👍 to confirm delivery
    try {
      await bot.api.setMessageReaction(message.chat.id, message.message_id, [
        { type: 'emoji', emoji: '👍' },
      ]);
    } catch {
      // Ignore reaction errors
    }
  } catch (error) {
    console.error(`Failed to send message to user ${targetUserId}:`, error);

    // React with 👎 to indicate failure
    try {
      await bot.api.setMessageReaction(message.chat.id, message.message_id, [
        { type: 'emoji', emoji: '👎' },
      ]);
    } catch {
      // Ignore reaction errors
    }

    // Send error message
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
        reply_to_message_id: message.message_id,
      }
    );
  }
}

// ============================================
// BOT INITIALIZATION
// ============================================

// Default grammY timeout is 500 s; a stuck Telegram call would outlive the
// serverless function. Fail fast instead.
// ============================================
// The bot is built per token so a token replaced from /admin is picked up
// without a redeploy (see handlerFor below). Everything up to bot.catch is
// the original handler setup, unchanged, inside this factory.
// ============================================
function buildBot(token: string): Bot {
// Bot's own id (from the token) to ignore its own messages in the group.
const BOT_ID = parseInt(token.split(':')[0], 10) || 0;

const bot = new Bot(token, { client: { timeoutSeconds: 10 } });

// Chats whose inline buttons may drive admin actions: the forum group and the
// fallback admin chat (bookings without a client topic are posted there).
const ADMIN_CHAT_IDS = new Set(
  [ADMIN_GROUP_ID, parseInt((process.env.TELEGRAM_ADMIN_CHAT_ID || '').trim(), 10)].filter(
    (n) => Number.isFinite(n) && n !== 0
  )
);

// ============================================
// RATE LIMIT MIDDLEWARE (must run before any handler)
// Drops updates from users exceeding the per-minute quota in private chats.
// Admin group traffic is never limited.
// ============================================
bot.use(async (ctx, next) => {
  const userId = ctx.from?.id;
  if (userId && ctx.chat?.type === 'private' && isRateLimited(String(userId))) {
    console.warn(`[FORUM BOT] Rate limit hit for user ${userId}, dropping update`);
    return; // silently drop - do not call next()
  }
  await next();
});

// ============================================
// CALLBACK GUARD: every inline button in this bot is an admin action
// (confirm/reject/cancel bookings, stats, Excel export with client PII).
// Telegram lets a modified client send arbitrary callback_data for any bot
// message it can see, so accept callbacks only from the admin chats.
// ============================================
bot.on('callback_query', async (ctx, next) => {
  const chatId = ctx.callbackQuery.message?.chat.id;
  if (chatId === undefined || !ADMIN_CHAT_IDS.has(chatId)) {
    console.warn(
      `[CALLBACK] Rejected callback from chat ${chatId ?? 'unknown'} (user ${ctx.from?.id})`
    );
    await ctx.answerCallbackQuery({ text: '⛔ Недоступно' }).catch(() => {});
    return;
  }
  await next();
});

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
    const connectToken = payload; // Short-lived single-use token from the website

    console.log(`[FORUM BOT] Deep link detected, validating connect token for user ${telegramUserId}`);

    try {
      // Find profile by live connect token
      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('id, full_name, telegram_connect_expires_at')
        .eq('telegram_connect_token', connectToken)
        .single();

      if (profileError || !profile) {
        console.warn('[FORUM BOT] Invalid connect token');
        await ctx.reply(
          '❌ Ссылка недействительна. Откройте личный кабинет на сайте и нажмите «Подключить Telegram» ещё раз.',
          { reply_markup: { remove_keyboard: true } }
        );
        return;
      }

      // Reject expired tokens
      if (
        !profile.telegram_connect_expires_at ||
        new Date(profile.telegram_connect_expires_at).getTime() < Date.now()
      ) {
        console.warn('[FORUM BOT] Expired connect token');
        await ctx.reply(
          '⌛ Ссылка устарела. Сгенерируйте новую кнопкой «Подключить Telegram» в личном кабинете.',
          { reply_markup: { remove_keyboard: true } }
        );
        return;
      }

      // Link Telegram to the profile and consume (clear) the token
      const { error: updateError } = await supabase
        .from('profiles')
        .update({
          telegram_user_id: telegramUserId,
          telegram_username: telegramUsername || null,
          telegram_connect_token: null,
          telegram_connect_expires_at: null,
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
        `📝 Также вы можете написать нам любой вопрос, мы ответим в ближайшее время\\.`,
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
    '🐕 Для бронирования посетите наш сайт: tbilidog.ge',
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

  // First, remove any existing Reply Keyboard
  await bot.api.sendMessage(
    ADMIN_GROUP_ID,
    '⌨️ _Клавиатура удалена_',
    {
      parse_mode: 'MarkdownV2',
      message_thread_id: threadId,
      reply_markup: { remove_keyboard: true },
    }
  );

  // Then send INLINE keyboard - it will be attached to this specific message in the control thread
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

// NOTE: Old bot.hears() handlers removed - all admin functionality now uses inline keyboard callbacks

// ============================================
// BOOKING STATUS TRANSITIONS FROM TELEGRAM BUTTONS
// ============================================

const STATUS_LABELS_RU: Record<string, string> = {
  pending: 'ожидает',
  confirmed: 'подтверждена',
  rejected: 'отклонена',
  cancelled: 'отменена',
  completed: 'завершена',
};

type TransitionResult =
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
async function transitionBookingStatus(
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
async function notDeliveredNote(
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

async function replyTransitionFailure(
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
        .order('created_at', { ascending: false })
        .limit(5000);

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

      await bot.api.sendDocument(ADMIN_GROUP_ID, new InputFile(Buffer.from(buffer as ArrayBuffer), fileName), {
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
        `📅 <b>Даты:</b> ${format(parseISO(booking.start_date), 'dd.MM.yyyy')} - ${format(parseISO(booking.end_date), 'dd.MM.yyyy')}\n` +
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

      const confirmed = await transitionBookingStatus(supabase, bookingId, ['pending'], 'confirmed');
      if (!confirmed.ok) {
        await replyTransitionFailure(ctx, confirmed, 'подтвердить');
        return;
      }

      const delivered = await notifyClientBookingStatus(supabase, bookingId, 'confirmed');
      const note = escapeHtml(await notDeliveredNote(supabase, bookingId, delivered));

      await ctx.editMessageText('✅ <b>Бронирование подтверждено!</b>' + note, {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '🔙 Назад к списку', callback_data: 'adm_back_list' }]],
        },
      });

      console.log(`[CALLBACK] Booking ${bookingId} confirmed`);
      // Requests still waiting on days this booking just filled -> hint.
      await reportWaitingOnFullDays(supabase, bookingId);
      return;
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
        await replyTransitionFailure(ctx, cancelled, 'отменить');
        return;
      }

      const delivered = await notifyClientBookingStatus(supabase, bookingId, 'cancelled');
      const note = escapeHtml(await notDeliveredNote(supabase, bookingId, delivered));

      await ctx.editMessageText('🚫 <b>Бронирование отменено</b>' + note, {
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

      // Compare-and-swap: only a still-pending booking may be confirmed. Without
      // this guard a stale "Confirm" button resurrected bookings the client had
      // already cancelled (and told the client they were confirmed).
      const confirmed = await transitionBookingStatus(supabase, bookingId, ['pending'], 'confirmed');
      if (!confirmed.ok) {
        await replyTransitionFailure(ctx, confirmed, 'подтвердить');
        return;
      }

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
      return;
    }

    // ========================================
    // BOOKING NOTIFICATIONS: Reject
    // ========================================
    if (data.startsWith('reject_')) {
      // Step 1: ask for a reason (shown to the client). Nothing changes yet.
      const bookingId = data.replace('reject_', '');
      await ctx.answerCallbackQuery({ text: 'Выберите причину' });
      const reasonRows = REJECT_REASON_BUTTONS.map((r) => [
        { text: r.label, callback_data: `rjr_${bookingId}_${r.code}` },
      ]);
      reasonRows.push([{ text: '↩️ Не отклонять', callback_data: `rjback_${bookingId}` }]);
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: reasonRows } });
      return;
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
      return;
    }

    if (data.startsWith('rjr_')) {
      // Step 2: rjr_<uuid>_<code>
      const rest = data.slice('rjr_'.length);
      const bookingId = rest.slice(0, 36);
      const reason = reasonFromCode(rest.slice(37));
      console.log(`[CALLBACK] Reject booking notification: ${bookingId}`);

      await ctx.answerCallbackQuery({ text: '⏳ Отклоняем...' });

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
        await replyTransitionFailure(ctx, rejected, 'отклонить');
        return;
      }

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
      // Name and phone come from the public booking form — escape them for HTML
      // parse_mode (a crafted name could otherwise break the message or inject
      // links into the admin chat).
      const safePhone = escapeHtml(clientPhone);
      const phoneLink = clientPhone !== 'Не указан'
        ? `<a href="tel:${escapeHtml(clientPhone.replace(/[^\d+]/g, ''))}">${safePhone}</a>`
        : safePhone;

      await ctx.api.sendMessage(ctx.chat!.id,
        `📞 <b>Контакт клиента</b>\n\n` +
        `👤 <b>Имя:</b> ${escapeHtml(profile?.full_name || 'Клиент')}\n` +
        `📱 <b>Телефон:</b> ${phoneLink}`,
        { parse_mode: 'HTML', message_thread_id: threadId }
      );

      console.log(`[CALLBACK] Contact sent for booking ${bookingId}`);
      return;
    }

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
        return;
      }

      // Dates are required to occupy the calendar.
      if (!lead.start_date || !lead.end_date) {
        await ctx.reply(
          '⚠️ В заявке нет дат. Уточните их у клиента и оформите бронь вручную.',
          { message_thread_id: leadThreadId }
        );
        return;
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
          return;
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
          return;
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
        return;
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
      return;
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
        return;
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
      return;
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
        return;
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

    console.log(`[FORUM BOT] Phone saved for user ${userId}`);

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

  // Log message metadata only (no message content - avoid PII in logs)
  console.log(`[FORUM BOT] Received message:`, {
    chatType,
    isAdminGroup: chatId === ADMIN_GROUP_ID,
    messageThreadId: message.message_thread_id,
    fromBot: message.from?.is_bot,
    hasText: !!message.text,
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

      // Process messages in topics OR replies in General topic
      const isInTopic = !!message.message_thread_id;
      // Check if this is a reply to a forwarded message (forward_origin exists)
      const replyMsg = message.reply_to_message;
      const isReplyToForward = !isInTopic && replyMsg?.forward_origin;

      if (!isInTopic && !isReplyToForward) {
        console.log(`[FORUM BOT] Message not in a topic and not a reply to forward, ignoring`);
        return;
      }

      if (isReplyToForward) {
        console.log(`[FORUM BOT] Reply to forwarded message in General topic, processing...`);
      } else {
        console.log(`[FORUM BOT] Forwarding admin reply from thread ${message.message_thread_id}, sender: ${senderId}`);
      }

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
// Routine Telegram responses that are not failures worth paging an admin for.
const BENIGN_TELEGRAM_ERRORS = /message is not modified|query is too old|query ID is invalid/i;

bot.catch(async (err) => {
  const ctx = err.ctx;
  console.error(`Error while handling update ${ctx.update.update_id}:`);

  const e = err.error;
  if (e instanceof GrammyError) {
    console.error('Error in request:', e.description);
    if (BENIGN_TELEGRAM_ERRORS.test(e.description)) return;
  } else if (e instanceof HttpError) {
    console.error('Could not contact Telegram:', e);
  } else {
    console.error('Unknown error:', e);
  }
  await alertAdmin('bot/handler', e, { updateId: ctx.update.update_id });
});

return bot;
}

// ============================================
// WEBHOOK HANDLER
// ============================================

// grammY verifies the X-Telegram-Bot-Api-Secret-Token header against this
// secret itself (reads the header, not the body). Passing undefined disables
// the check (for setups without a secret).
let current: { token: string; handle: (req: Request) => Promise<Response> } | null = null;

function handlerFor(token: string) {
  if (!current || current.token !== token) {
    // grammY verifies X-Telegram-Bot-Api-Secret-Token against this secret.
    current = {
      token,
      handle: webhookCallback(buildBot(token), 'std/http', { secretToken: WEBHOOK_SECRET }),
    };
  }
  return current.handle;
}

export async function POST(request: NextRequest) {
  // Fail closed: without a configured secret we cannot verify that an incoming
  // update genuinely comes from Telegram (the secret-token header check is
  // disabled). Refusing here prevents anyone from POSTing forged updates that
  // would drive privileged admin callbacks (confirm/cancel bookings, dump PII).
  if (!WEBHOOK_SECRET) {
    console.error('[WEBHOOK] TELEGRAM_WEBHOOK_SECRET is not set — rejecting update (cannot verify authenticity)');
    return NextResponse.json({ error: 'Webhook not configured' }, { status: 503 });
  }
  const token = await getBotToken();
  if (!token) {
    console.error('[WEBHOOK] no bot token (env or /admin) — rejecting update');
    return NextResponse.json({ error: 'Bot not configured' }, { status: 503 });
  }
  try {
    return await handlerFor(token)(request);
  } catch (error) {
    console.error('[WEBHOOK] Error:', error);
    // Always return 200 to prevent Telegram from retrying
    return NextResponse.json({ ok: true });
  }
}

export async function GET() {
  // Health check endpoint - minimal info for security
  return NextResponse.json({
    status: 'ok',
    service: 'telegram-webhook',
    timestamp: new Date().toISOString(),
  });
}
