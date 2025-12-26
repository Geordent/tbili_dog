// ============================================
// API: Create Booking
// With availability check and Telegram notification
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createSupabaseServer } from '@/lib/supabase/server';
import { bookingFormSchema } from '@/lib/validations';
import { getServiceName } from '@/config/pricing';

// Create admin client without type constraints for flexibility
function getAdminClient() {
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

// Telegram config
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN!;
const TELEGRAM_ADMIN_CHAT_ID = process.env.TELEGRAM_ADMIN_CHAT_ID!;
// Forum group for personalized topics (if configured)
const TELEGRAM_ADMIN_GROUP_ID = process.env.TELEGRAM_ADMIN_GROUP_ID;

// ============================================
// TELEGRAM HELPERS
// ============================================

function escapeMarkdown(text: string | number): string {
  if (!text) return '';
  return String(text).replace(/[_*[\]()~`>#+=|{}.!-]/g, '\\$&');
}

function formatTelegramMessage(
  data: {
    fullName: string;
    phone: string;
    petName: string;
    petBreed?: string;
    petAge?: number;
    serviceType: string;
    paymentMethod: string;
    notes?: string;
    startDate: string;
    endDate: string;
    totalPrice: number;
  },
  bookingId: string
): string {
  const paymentLabel = data.paymentMethod === 'cash' ? '💵 Наличные' : '💳 Онлайн';

  const formatDate = (dateStr: string) => {
    const date = new Date(dateStr);
    return escapeMarkdown(
      date.toLocaleDateString('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      })
    );
  };

  const startDate = new Date(data.startDate);
  const endDate = new Date(data.endDate);
  const days = Math.ceil((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24)) + 1;

  return `🐕 *НОВАЯ ЗАЯВКА* \\#${escapeMarkdown(bookingId.slice(0, 8).toUpperCase())}

━━━━━━━━━━━━━━━━━━━━

👤 *КЛИЕНТ:*
• Имя: ${escapeMarkdown(data.fullName)}
• Телефон: \`${escapeMarkdown(data.phone)}\`
• Оплата: ${escapeMarkdown(paymentLabel)}

🐾 *ПИТОМЕЦ:*
• ${escapeMarkdown(data.petName)} \\(${escapeMarkdown(data.petBreed || 'Порода не указана')}, ${escapeMarkdown(data.petAge || '?')} лет\\)

━━━━━━━━━━━━━━━━━━━━

🛎️ *Услуга:* ${escapeMarkdown(getServiceName(data.serviceType as 'hotel' | 'daycare' | 'grooming'))}
📅 *Даты:* ${formatDate(data.startDate)} — ${formatDate(data.endDate)} \\(${days} дн\\.\\)
💰 *Итого:* *${escapeMarkdown(data.totalPrice)} GEL*

${data.notes ? `💬 *Комментарий:* ${escapeMarkdown(data.notes)}` : ''}`;
}

function getInlineKeyboard(bookingId: string) {
  return {
    inline_keyboard: [
      [
        { text: '✅ Подтвердить', callback_data: `confirm_${bookingId}` },
        { text: '❌ Отклонить', callback_data: `reject_${bookingId}` },
      ],
      [{ text: '📞 Связаться', callback_data: `contact_${bookingId}` }],
    ],
  };
}

interface TelegramNotificationOptions {
  text: string;
  replyMarkup: object;
  threadId?: number | null;
}

async function sendTelegramNotification(
  options: TelegramNotificationOptions
): Promise<{ ok: boolean; messageId?: number; error?: string }> {
  const { text, replyMarkup, threadId } = options;

  try {
    if (!TELEGRAM_BOT_TOKEN) {
      console.error('Telegram bot token missing');
      return { ok: false, error: 'Telegram not configured' };
    }

    // Determine target chat:
    // - If threadId provided and forum group configured → send to forum topic
    // - Otherwise → send to admin chat (fallback)
    const useForumGroup = TELEGRAM_ADMIN_GROUP_ID && threadId;
    const chatId = useForumGroup ? TELEGRAM_ADMIN_GROUP_ID : TELEGRAM_ADMIN_CHAT_ID;

    if (!chatId) {
      console.error('No Telegram chat ID configured');
      return { ok: false, error: 'Telegram chat not configured' };
    }

    const payload: Record<string, unknown> = {
      chat_id: chatId,
      text,
      parse_mode: 'MarkdownV2',
      reply_markup: replyMarkup,
    };

    // Add thread_id if sending to forum topic
    if (useForumGroup && threadId) {
      payload.message_thread_id = threadId;
    }

    console.log('[BOOKING] Sending Telegram notification:', {
      chatId,
      threadId: threadId || 'general',
      useForumGroup,
    });

    const response = await fetch(
      `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );

    const result = await response.json();

    if (!result.ok) {
      console.error('Telegram API error:', result);
      // If forum topic failed, try fallback to admin chat
      if (useForumGroup && TELEGRAM_ADMIN_CHAT_ID) {
        console.log('[BOOKING] Forum topic failed, trying fallback to admin chat');
        return sendTelegramNotification({ text, replyMarkup, threadId: null });
      }
      return { ok: false, error: result.description };
    }

    return { ok: true, messageId: result.result.message_id };
  } catch (error) {
    console.error('Telegram send error:', error);
    return { ok: false, error: String(error) };
  }
}

/**
 * Find user's Telegram thread by profile_id (primary method - deep linking)
 */
async function findTelegramThreadByProfileId(
  supabase: ReturnType<typeof getAdminClient>,
  profileId: string
): Promise<number | null> {
  try {
    const { data, error } = await supabase
      .from('telegram_threads')
      .select('thread_id')
      .eq('profile_id', profileId)
      .single();

    if (error || !data) {
      console.log('[BOOKING] No telegram thread found for profile:', profileId);
      return null;
    }

    console.log('[BOOKING] Found thread by profile_id:', data.thread_id);
    return data.thread_id;
  } catch (error) {
    console.error('[BOOKING] Error finding telegram thread by profile:', error);
    return null;
  }
}

/**
 * Normalize phone number - keep only digits
 * Examples: "+7 (999) 123-45-67" -> "79991234567"
 */
function normalizePhone(phone: string): string {
  return phone.replace(/\D/g, '');
}

/**
 * Find user's Telegram thread by phone number (fallback method)
 */
async function findTelegramThreadByPhone(
  supabase: ReturnType<typeof getAdminClient>,
  phone: string
): Promise<number | null> {
  try {
    // Normalize phone - keep only digits
    const normalizedPhone = normalizePhone(phone);

    if (normalizedPhone.length < 9) {
      console.log('[BOOKING] Phone too short for matching:', phone);
      return null;
    }

    const { data, error } = await supabase
      .from('telegram_threads')
      .select('thread_id, phone')
      .not('phone', 'is', null);

    if (error || !data) {
      console.log('[BOOKING] No telegram threads with phone found');
      return null;
    }

    // Find matching phone (with normalization)
    // Compare last 9 digits to handle country code differences (+7 vs 8 vs 7)
    const phoneLastDigits = normalizedPhone.slice(-9);

    for (const thread of data) {
      if (thread.phone) {
        const threadPhone = normalizePhone(thread.phone);
        const threadLastDigits = threadPhone.slice(-9);

        // Match if last 9 digits are the same
        if (phoneLastDigits === threadLastDigits) {
          console.log('[BOOKING] Found matching thread by phone:', thread.thread_id);
          return thread.thread_id;
        }
      }
    }

    console.log('[BOOKING] No matching thread found for phone:', phone);
    return null;
  } catch (error) {
    console.error('[BOOKING] Error finding telegram thread:', error);
    return null;
  }
}

// ============================================
// MAIN HANDLER
// ============================================

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();

    // Validate with Zod
    const validationResult = bookingFormSchema.safeParse(body);
    if (!validationResult.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validationResult.error.flatten() },
        { status: 400 }
      );
    }

    const data = validationResult.data;
    const supabaseAdmin = getAdminClient();

    // ============================================
    // DOUBLE CHECK AVAILABILITY (Race condition protection)
    // ============================================

    // Using type assertion as the function may not exist yet in DB
    const { data: availabilityCheck, error: availError } = await (supabaseAdmin.rpc as Function)(
      'check_booking_availability',
      {
        p_start_date: data.startDate,
        p_end_date: data.endDate,
        p_user_id: null, // Guest booking without auth
      }
    );

    if (availError) {
      console.error('Availability check failed:', availError);
      // Continue without the check if function doesn't exist
    } else if (availabilityCheck && availabilityCheck.length > 0) {
      const check = availabilityCheck[0];
      if (!check.can_book) {
        return NextResponse.json(
          { error: check.reason || 'Selected dates are not available' },
          { status: 409 }
        );
      }
    }

    // ============================================
    // CHECK FOR EXISTING PROFILE BY PHONE
    // ============================================

    let profileId: string;

    const { data: existingProfile } = await supabaseAdmin
      .from('profiles')
      .select('id')
      .eq('phone', data.phone)
      .single();

    if (existingProfile) {
      // Update existing profile name if different
      await supabaseAdmin
        .from('profiles')
        .update({ full_name: data.fullName })
        .eq('id', existingProfile.id);

      profileId = existingProfile.id;
    } else {
      // Create new guest profile (no auth_user_id for guests)
      const { data: newProfile, error: profileError } = await supabaseAdmin
        .from('profiles')
        .insert({
          full_name: data.fullName,
          phone: data.phone,
          // No auth_user_id for guest bookings - will be linked if user registers later
        })
        .select()
        .single();

      if (profileError) {
        console.error('Profile creation error:', profileError);
        return NextResponse.json(
          { error: 'Failed to create profile' },
          { status: 500 }
        );
      }

      profileId = newProfile.id;
    }

    // ============================================
    // CHECK FOR EXISTING PET OR CREATE NEW
    // ============================================

    let petId: string;

    const { data: existingPet } = await supabaseAdmin
      .from('pets')
      .select('id')
      .eq('owner_id', profileId)
      .eq('name', data.petName)
      .single();

    if (existingPet) {
      // Update existing pet info
      await supabaseAdmin
        .from('pets')
        .update({
          breed: data.petBreed || null,
          age: data.petAge ? parseInt(data.petAge, 10) : null,
        })
        .eq('id', existingPet.id);

      petId = existingPet.id;
    } else {
      // Create new pet
      const { data: newPet, error: petError } = await supabaseAdmin
        .from('pets')
        .insert({
          owner_id: profileId,
          name: data.petName,
          breed: data.petBreed || null,
          age: data.petAge ? parseInt(data.petAge, 10) : null,
        })
        .select()
        .single();

      if (petError) {
        console.error('Pet creation error:', petError);
        return NextResponse.json(
          { error: 'Failed to create pet record' },
          { status: 500 }
        );
      }

      petId = newPet.id;
    }

    // ============================================
    // CREATE BOOKING
    // ============================================

    const { data: booking, error: bookingError } = await supabaseAdmin
      .from('bookings')
      .insert({
        user_id: profileId,
        pet_id: petId,
        start_date: data.startDate,
        end_date: data.endDate,
        service_type: data.serviceType,
        payment_method: data.paymentMethod,
        total_price: data.totalPrice,
        notes: data.notes || null,
        status: 'pending',
      })
      .select()
      .single();

    if (bookingError) {
      console.error('Booking creation error:', bookingError);

      // Check if it's an availability error from the trigger
      if (bookingError.message?.includes('not available')) {
        return NextResponse.json(
          { error: bookingError.message },
          { status: 409 }
        );
      }

      return NextResponse.json(
        { error: 'Failed to create booking' },
        { status: 500 }
      );
    }

    // ============================================
    // SEND TELEGRAM NOTIFICATION
    // ============================================

    const message = formatTelegramMessage(
      {
        ...data,
        petAge: data.petAge ? parseInt(data.petAge, 10) : undefined,
      },
      booking.id
    );
    const keyboard = getInlineKeyboard(booking.id);

    // Try to find user's Telegram thread
    // Priority: 1) By profile_id (deep linking), 2) By phone (legacy)
    let userThreadId = await findTelegramThreadByProfileId(supabaseAdmin, profileId);

    if (!userThreadId) {
      // Fallback to phone-based lookup
      userThreadId = await findTelegramThreadByPhone(supabaseAdmin, data.phone);
    }

    console.log('[BOOKING] Sending notification to thread:', userThreadId || 'general');

    const telegramResult = await sendTelegramNotification({
      text: message,
      replyMarkup: keyboard,
      threadId: userThreadId,
    });

    // Save Telegram message ID
    if (telegramResult.ok && telegramResult.messageId) {
      await supabaseAdmin
        .from('bookings')
        .update({ telegram_message_id: telegramResult.messageId })
        .eq('id', booking.id);
    }

    return NextResponse.json({
      success: true,
      bookingId: booking.id,
      telegramSent: telegramResult.ok,
    });
  } catch (error) {
    console.error('Booking API error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// ============================================
// GET BOOKINGS (for authenticated users)
// ============================================

export async function GET(request: NextRequest) {
  try {
    const supabase = await createSupabaseServer();

    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

    // First get the profile ID for this auth user
    const { data: profileData } = await supabase
      .from('profiles')
      .select('id')
      .eq('auth_user_id', user.id)
      .single();

    const profile = profileData as { id: string } | null;

    if (!profile) {
      return NextResponse.json({ bookings: [] });
    }

    const { data: bookings, error } = await supabase
      .from('bookings')
      .select(`
        *,
        pet:pets(name, breed, age)
      `)
      .eq('user_id', profile.id)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Bookings fetch error:', error);
      return NextResponse.json(
        { error: 'Failed to fetch bookings' },
        { status: 500 }
      );
    }

    return NextResponse.json({ bookings });
  } catch (error) {
    console.error('Bookings GET error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
