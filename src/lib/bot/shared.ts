// Telegram bot: config, Supabase client, rate limit, forum-topic helpers and
// message forwarding. Moved out of src/app/api/telegram/forum/route.ts as is.
import { createClient } from '@supabase/supabase-js';
import { Bot, GrammyError } from 'grammy';
import type { Message } from 'grammy/types';
import { LRUCache } from 'lru-cache';
import { alertAdmin } from '@/lib/alert';
import { firstMessageReply } from '@/lib/bot-texts';

// ============================================
// RATE LIMITING
// Prevents spam attacks (max 20 requests per minute per user)
// ============================================
export const rateLimitCache = new LRUCache<string, number[]>({
  max: 10000, // Max 10k users tracked
  ttl: 60000, // 1 minute TTL
});

export const RATE_LIMIT_MAX = 20; // Max requests per window
export const RATE_LIMIT_WINDOW = 60000; // 1 minute window

export function isRateLimited(userId: string): boolean {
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
export const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
export const ADMIN_GROUP_ID_RAW = process.env.TELEGRAM_ADMIN_GROUP_ID || '';
// Parse and normalize the group ID (handle potential spaces, ensure it's a number)
export const ADMIN_GROUP_ID = parseInt(ADMIN_GROUP_ID_RAW.trim(), 10);

// Admin control thread ID (for "Управление" topic)
// Set this to the thread_id of your control topic, or 0 to use current thread
export const ADMIN_CONTROL_THREAD_ID = parseInt(process.env.TELEGRAM_ADMIN_CONTROL_THREAD_ID || '0', 10);

// Webhook secret token for verification (set when calling setWebhook)
export const WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET || '';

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
export function getAdminThreadId(): number | undefined {
  if (ADMIN_CONTROL_THREAD_ID && ADMIN_CONTROL_THREAD_ID !== 0) {
    return ADMIN_CONTROL_THREAD_ID;
  }
  // Return undefined if not configured - will send to General
  return undefined;
}

// ============================================
// SUPABASE CLIENT
// ============================================

export function getSupabaseAdmin() {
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
export const THREAD_NOT_FOUND_ERRORS = [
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
export function getUserDisplayName(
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
export function isThreadNotFoundError(error: unknown): boolean {
  if (error instanceof GrammyError) {
    const description = error.description.toLowerCase();
    return THREAD_NOT_FOUND_ERRORS.some((e) => description.includes(e.toLowerCase()));
  }
  return false;
}

/**
 * Get or create thread for user with proper concurrency handling
 */
export async function getOrCreateThread(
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
export async function recreateThread(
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
export function escapeMarkdown(text: string): string {
  return text.replace(/[_*[\]()~`>#+=|{}.!\\-]/g, '\\$&');
}

/**
 * Escape characters for HTML parse_mode. Used for untrusted input such as
 * public lead data (the lead form is submitted without authentication).
 */
export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Normalize phone number - keep only digits
 * Examples: "+7 (999) 123-45-67" -> "79991234567"
 */
export function normalizePhone(phone: string): string {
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
export async function forwardToForum(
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
export async function forwardToUser(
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
