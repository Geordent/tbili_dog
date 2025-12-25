// ============================================
// Telegram Webhook Handler
// Handles admin actions (confirm, reject, contact)
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

function getAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN!;

// ============================================
// TYPES
// ============================================

interface TelegramUpdate {
  update_id: number;
  callback_query?: {
    id: string;
    from: { id: number; first_name: string };
    message: {
      message_id: number;
      chat: { id: number };
      text: string;
    };
    data: string;
  };
}

interface ProfileData {
  full_name: string;
  phone: string;
}

// ============================================
// TELEGRAM API HELPERS
// ============================================

async function answerCallbackQuery(
  callbackQueryId: string,
  text: string,
  showAlert = false
) {
  await fetch(
    `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/answerCallbackQuery`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        callback_query_id: callbackQueryId,
        text,
        show_alert: showAlert,
      }),
    }
  );
}

async function editMessageReplyMarkup(
  chatId: number,
  messageId: number,
  replyMarkup: object | null
) {
  await fetch(
    `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/editMessageReplyMarkup`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: replyMarkup,
      }),
    }
  );
}

async function sendMessage(chatId: number, text: string) {
  await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: 'MarkdownV2',
    }),
  });
}

function escapeMarkdown(text: string): string {
  return text.replace(/[_*[\]()~`>#+=|{}.!-]/g, '\\$&');
}

// ============================================
// ACTION HANDLERS
// ============================================

async function handleConfirm(bookingId: string): Promise<string> {
  const supabase = getAdminClient();

  const { error } = await supabase
    .from('bookings')
    .update({
      status: 'confirmed',
      updated_at: new Date().toISOString(),
    })
    .eq('id', bookingId);

  if (error) {
    console.error('Confirm error:', error);
    return '❌ Ошибка подтверждения';
  }

  return '✅ Бронирование подтверждено!';
}

async function handleReject(bookingId: string): Promise<string> {
  const supabase = getAdminClient();

  const { error } = await supabase
    .from('bookings')
    .update({
      status: 'rejected',
      updated_at: new Date().toISOString(),
    })
    .eq('id', bookingId);

  if (error) {
    console.error('Reject error:', error);
    return '❌ Ошибка отклонения';
  }

  return '❌ Бронирование отклонено';
}

async function handleContact(
  bookingId: string
): Promise<{ phone: string; name: string } | null> {
  const supabase = getAdminClient();

  const { data, error } = await supabase
    .from('bookings')
    .select('profiles:user_id (full_name, phone)')
    .eq('id', bookingId)
    .single();

  if (error || !data) return null;

  // Type assertion for the joined data
  const profile = data.profiles as unknown as ProfileData;

  if (!profile) return null;

  return {
    phone: profile.phone,
    name: profile.full_name,
  };
}

// ============================================
// MAIN HANDLER
// ============================================

export async function POST(request: NextRequest) {
  try {
    const update: TelegramUpdate = await request.json();

    // Only handle callback_query (button clicks)
    if (!update.callback_query) {
      return NextResponse.json({ ok: true });
    }

    const { callback_query } = update;
    const { id: queryId, data: callbackData, message } = callback_query;
    const chatId = message.chat.id;
    const messageId = message.message_id;

    // Parse callback_data: "confirm_UUID" | "reject_UUID" | "contact_UUID"
    const [action, ...bookingIdParts] = callbackData.split('_');
    const bookingId = bookingIdParts.join('_'); // Handle UUIDs with underscores

    if (!bookingId || bookingId === 'noop') {
      if (action === 'noop') {
        await answerCallbackQuery(queryId, 'Действие уже выполнено');
      } else {
        await answerCallbackQuery(queryId, '⚠️ Некорректные данные');
      }
      return NextResponse.json({ ok: true });
    }

    let responseText = '';
    let newKeyboard: object | null = null;

    switch (action) {
      case 'confirm': {
        responseText = await handleConfirm(bookingId);
        newKeyboard = {
          inline_keyboard: [
            [{ text: '✅ ПОДТВЕРЖДЕНО', callback_data: 'noop' }],
          ],
        };
        break;
      }

      case 'reject': {
        responseText = await handleReject(bookingId);
        newKeyboard = {
          inline_keyboard: [[{ text: '❌ ОТКЛОНЕНО', callback_data: 'noop' }]],
        };
        break;
      }

      case 'contact': {
        const contact = await handleContact(bookingId);
        if (contact) {
          responseText = `📞 ${contact.name}: ${contact.phone}`;
          await sendMessage(
            chatId,
            `📞 *Контакт клиента:*\n\`${escapeMarkdown(contact.phone)}\`\n_${escapeMarkdown(contact.name)}_`
          );
        } else {
          responseText = '❌ Контакт не найден';
        }
        break;
      }

      default: {
        responseText = '⚠️ Неизвестное действие';
      }
    }

    // Answer the callback (removes loading indicator)
    await answerCallbackQuery(queryId, responseText, true);

    // Update keyboard if needed
    if (newKeyboard) {
      await editMessageReplyMarkup(chatId, messageId, newKeyboard);
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Webhook error:', error);
    // Telegram expects 200 OK even on errors
    return NextResponse.json({ ok: true });
  }
}

// GET for webhook verification
export async function GET() {
  return NextResponse.json({
    status: 'TbiliDog Telegram Webhook is active',
    timestamp: new Date().toISOString(),
  });
}
