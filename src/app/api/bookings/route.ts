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

async function sendTelegramNotification(
  text: string,
  replyMarkup: object
): Promise<{ ok: boolean; messageId?: number; error?: string }> {
  try {
    if (!TELEGRAM_ADMIN_CHAT_ID || !TELEGRAM_BOT_TOKEN) {
      console.error('Telegram credentials missing');
      return { ok: false, error: 'Telegram not configured' };
    }

    const response = await fetch(
      `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: TELEGRAM_ADMIN_CHAT_ID,
          text,
          parse_mode: 'MarkdownV2',
          reply_markup: replyMarkup,
        }),
      }
    );

    const result = await response.json();

    if (!result.ok) {
      console.error('Telegram API error:', result);
      return { ok: false, error: result.description };
    }

    return { ok: true, messageId: result.result.message_id };
  } catch (error) {
    console.error('Telegram send error:', error);
    return { ok: false, error: String(error) };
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
    const telegramResult = await sendTelegramNotification(message, keyboard);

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
