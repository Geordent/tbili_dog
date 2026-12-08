// ============================================
// Telegram Forum Bot Webhook Handler
// Bridges private messages with forum topics
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { Bot, webhookCallback, GrammyError, HttpError } from 'grammy';
import { alertAdmin } from '@/lib/alert';
import { getBotToken } from '@/lib/bot-token';

import { handleAdminMenuCallback } from '@/lib/bot/callbacks-admin-menu';
import { handleBookingCallback } from '@/lib/bot/callbacks-booking';
import { handleLeadCallback } from '@/lib/bot/callbacks-lead';
import { isRateLimited, ADMIN_GROUP_ID, WEBHOOK_SECRET, getAdminThreadId, getSupabaseAdmin, getOrCreateThread, escapeMarkdown, normalizePhone, forwardToForum, forwardToUser } from '@/lib/bot/shared';
import { isAdminGroup, getAdminPanelKeyboard } from '@/lib/bot/admin-panel';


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
// UNIFIED CALLBACK QUERY ROUTER
// All callback_query handling in one place for reliability
// ============================================

bot.on('callback_query:data', async (ctx) => {
  const data = ctx.callbackQuery.data;

  console.log(`[CALLBACK] Received:`, {
    data,
    chatId: ctx.chat?.id,
    from: ctx.from?.id,
    messageId: ctx.callbackQuery.message?.message_id,
  });

  try {
    if (await handleAdminMenuCallback(ctx, data)) return;
    if (await handleBookingCallback(ctx, data)) return;
    if (await handleLeadCallback(ctx, data)) return;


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
