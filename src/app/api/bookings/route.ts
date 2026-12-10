// ============================================
// API: Create Booking
// With availability check and Telegram notification
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { LRUCache } from 'lru-cache';
import { createSupabaseServer } from '@/lib/supabase/server';
import { bookingFormSchema } from '@/lib/validations';
import { getServiceName, type ServiceType } from '@/config/pricing';
import { getPricingConfig, getServices, getAppSettings, getPricePeriods } from '@/lib/settings';
import { quoteOrder } from '@/lib/pricing-calc';
import { checkVisitPlan, formatHours, formatSlots } from '@/lib/visit-slots';
import { toFullPhone } from '@/lib/phone';
import { validateStayDates, STAY_DATE_MESSAGES } from '@/lib/booking-dates';
import { notifyClientBookingCreated } from '@/lib/telegram-notify';
import { alertAdmin } from '@/lib/alert';
import { callTelegram } from '@/lib/bot-token';
import { resolveClientProfile, sessionUserId } from '@/lib/client-profile';
import { precheckAvailability } from '@/lib/full-days';
import { logRefusal } from '@/lib/refusals';
import {
  fakeRef,
  findOpenDuplicate,
  isBotRequest,
  isHoneypotFilled,
  LIMIT_MESSAGES,
  registerSubmission,
} from '@/lib/form-guard';

// ============================================
// RATE LIMITING (public endpoint - keyed by client IP)
// Max 5 booking attempts per minute per IP to prevent spam/abuse.
// ============================================
const bookingRateLimit = new LRUCache<string, number[]>({
  max: 5000,
  ttl: 60_000,
});

const BOOKING_RATE_MAX = 5;
const BOOKING_RATE_WINDOW = 60_000;

function isBookingRateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (bookingRateLimit.get(ip) || []).filter(
    (ts) => now - ts < BOOKING_RATE_WINDOW
  );
  if (recent.length >= BOOKING_RATE_MAX) {
    return true;
  }
  recent.push(now);
  bookingRateLimit.set(ip, recent);
  return false;
}

function getClientIp(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return request.headers.get('x-real-ip') || 'unknown';
}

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
const TELEGRAM_ADMIN_CHAT_ID = process.env.TELEGRAM_ADMIN_CHAT_ID!;
// Forum group for personalized topics (if configured)
const TELEGRAM_ADMIN_GROUP_ID = process.env.TELEGRAM_ADMIN_GROUP_ID;

// ============================================
// FORUM TOPIC LOOKUP
// ============================================

/**
 * Find an existing forum topic for a client (by profile_id, then by phone).
 * Returns thread_id or null (fallback to General/admin chat).
 *
 * NOTE: This never CREATES a topic. Personal topics are keyed by
 * telegram_user_id (the telegram_threads primary key), which is only known
 * once the user starts the bot. Creating a topic from the web booking path
 * would produce an unlinkable orphan row and a duplicate topic per booking.
 */
async function getOrCreateClientThread(
  supabase: ReturnType<typeof getAdminClient>,
  profileId: string,
  clientName: string,
  phone: string
): Promise<number | null> {
  // 1. Try to find existing thread by profile_id
  const { data: existingThread } = await supabase
    .from('telegram_threads')
    .select('thread_id')
    .eq('profile_id', profileId)
    .single();

  if (existingThread?.thread_id) {
    console.log(`[BOOKING] Found existing thread for profile ${profileId}: ${existingThread.thread_id}`);
    return existingThread.thread_id;
  }

  // 2. Try to find by phone (legacy records). Exact match on the canonical
  //    international form so we never link a stranger whose number shares the
  //    same trailing 9 digits under a different country code.
  const fullPhone = toFullPhone(phone);
  if (fullPhone.length >= 9) {
    const { data: thread } = await supabase
      .from('telegram_threads')
      .select('thread_id, profile_id')
      .eq('phone', fullPhone)
      .limit(1)
      .maybeSingle();

    if (thread?.thread_id) {
      console.log(`[BOOKING] Found thread by phone: ${thread.thread_id}`);

      // Update record with profile_id if not set
      if (!thread.profile_id) {
        await supabase
          .from('telegram_threads')
          .update({ profile_id: profileId, updated_at: new Date().toISOString() })
          .eq('thread_id', thread.thread_id);
      }

      return thread.thread_id;
    }
  }

  // 3. No existing thread found.
  // We intentionally DO NOT create a forum topic here: a personal topic is keyed
  // by telegram_user_id (the table's primary key), which is unknown for a web
  // booking. Creating one would require an orphan row that can never be linked
  // back to the user and would spawn a duplicate topic on every booking.
  // The personal topic is created by the bot itself when the user runs /start.
  // Until then, notifications fall back to the General/admin chat.
  console.log(`[BOOKING] No thread for profile ${profileId}, falling back to General`);
  return null;
}

// ============================================
// TELEGRAM HELPERS
// ============================================

function escapeMarkdown(text: string | number): string {
  // Only empty string is "nothing" — keep a legitimate 0 (e.g. age/price 0).
  if (text === '') return '';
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
    serviceTypes?: string[];
    paymentMethod: string;
    notes?: string;
    startDate: string;
    endDate: string;
    totalPrice: number;
    priceOnRequest?: boolean;
    /** Home visits: "08:00-10:00, 18:00-21:00 (5 ч/день)". */
    visitsLine?: string | null;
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

${(() => {
    const list =
      data.serviceTypes && data.serviceTypes.length > 0
        ? data.serviceTypes
        : [data.serviceType];
    const names = list
      .map((s) => getServiceName(s as 'hotel' | 'daycare' | 'grooming'))
      .join(', ');
    const label = list.length > 1 ? 'Услуги' : 'Услуга';
    return `🛎️ *${label}:* ${escapeMarkdown(names)}`;
  })()}
📅 *Даты:* ${formatDate(data.startDate)} \\- ${formatDate(data.endDate)} \\(${days} дн\\.\\)
${data.visitsLine ? `🏠 *Визиты:* ${escapeMarkdown(data.visitsLine)}\n` : ''}💰 *Итого:* *${data.priceOnRequest ? 'по договорённости' : `${escapeMarkdown(data.totalPrice)} GEL`}*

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

    const result = await callTelegram<{ message_id: number }>('sendMessage', payload);

    if (!result.ok) {
      console.error('Telegram API error:', result);
      // If forum topic failed, try fallback to admin chat
      if (useForumGroup && TELEGRAM_ADMIN_CHAT_ID) {
        console.log('[BOOKING] Forum topic failed, trying fallback to admin chat');
        return sendTelegramNotification({ text, replyMarkup, threadId: null });
      }
      return { ok: false, error: result.description };
    }

    return { ok: true, messageId: result.result?.message_id };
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
    // ============================================
    // RATE LIMITING (per IP)
    // ============================================
    const clientIp = getClientIp(request);
    if (isBookingRateLimited(clientIp)) {
      return NextResponse.json(
        { error: 'Too many requests. Please try again in a minute.' },
        { status: 429 }
      );
    }

    const body = await request.json();

    // Anti-spam (src/lib/form-guard.ts): honeypot -> fake success, BotID -> 403.
    if (isHoneypotFilled(body)) {
      console.warn('[BOOKING] honeypot filled, dropped');
      const ref = fakeRef();
      return NextResponse.json({ success: true, bookingId: ref, bookingRef: ref, telegramSent: true });
    }
    if (await isBotRequest()) {
      return NextResponse.json({ error: 'Запрос отклонён. Обновите страницу и попробуйте ещё раз.' }, { status: 403 });
    }

    // Validate with Zod
    const validationResult = bookingFormSchema.safeParse(body);
    if (!validationResult.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validationResult.error.flatten() },
        { status: 400 }
      );
    }

    const data = validationResult.data;

    // Date sanity (authoritative — the client picker can be bypassed with a
    // crafted request): real calendar dates, end on/after start, never in the
    // past, and a bounded stay length (the availability check loops per day).
    const dateError = validateStayDates(data.startDate, data.endDate);
    if (dateError) {
      return NextResponse.json({ error: STAY_DATE_MESSAGES[dateError] }, { status: 400 });
    }

    // ============================================
    // SERVER-SIDE PRICE CALCULATION (never trust client total)
    // The client-supplied totalPrice is ignored; we recompute authoritatively.
    // ============================================
    const [pricingConfig, services, settings, pricePeriods] = await Promise.all([
      getPricingConfig(),
      getServices(),
      getAppSettings(),
      getPricePeriods(),
    ]);

    // Composite order: every selected service. Falls back to the single primary
    // service for older single-service payloads.
    const requestedServices =
      data.serviceTypes && data.serviceTypes.length > 0
        ? data.serviceTypes
        : [data.serviceType];

    // Only price services that are currently active. Mirrors /api/leads so the
    // two public entry points agree: a disabled service can never be booked,
    // and an on-request service is never given a bogus fixed price.
    const activeServices = services.filter((s) => s.active);
    const activeIds = new Set(activeServices.map((s) => s.id));
    const selectedServices = requestedServices.filter((s) => activeIds.has(s));
    if (selectedServices.length === 0) {
      return NextResponse.json(
        { error: 'Выбранные услуги недоступны' },
        { status: 400 }
      );
    }
    // Keep the stored primary service consistent with the active selection.
    const primaryService = selectedServices.includes(data.serviceType)
      ? data.serviceType
      : selectedServices[0];

    // Price-by-agreement when the global mode is on_request or any chosen
    // service is individually flagged. The booking is then stored without a
    // fixed price (0) and the admin notification says "по договорённости".
    const priceOnRequest =
      settings.pricingMode === 'on_request' ||
      selectedServices.some(
        (id) => activeServices.find((s) => s.id === id)?.price_on_request
      );
    // Home visits: not together with boarding, valid visit times, at least
    // the minimum hours per day set in /admin (src/lib/visit-slots.ts).
    const visitPlan = checkVisitPlan(selectedServices, data.visitSlots, pricingConfig.services.daycare.minDays, pricingConfig.services.daycare.minVisitMinutes);
    if (!visitPlan.ok) {
      return NextResponse.json({ error: visitPlan.error }, { status: 400 });
    }

    // Same calculation the form shows (units, seasonal periods, week discount).
    const totalPrice = priceOnRequest
      ? 0
      : quoteOrder(selectedServices, data.startDate, data.endDate, pricingConfig, pricePeriods, {
          hoursPerDay: visitPlan.hoursPerDay ?? undefined,
        }).total;

    const supabaseAdmin = getAdminClient();

    // Database-side limit per phone and per IP (migration 025).
    const limit = await registerSubmission(supabaseAdmin, 'booking', clientIp, data.phone);
    if (limit !== 'ok') {
      return NextResponse.json({ error: LIMIT_MESSAGES[limit] }, { status: 429 });
    }

    // Pending requests do not hold capacity (migration 024): only confirmed
    // bookings count, so there are no stale holds to release here. The daily
    // cron (/api/cron/expire-pending) closes requests whose start day passed.

    // ============================================
    // EARLY AVAILABILITY CHECK (friendly message; the DB trigger decides)
    // ============================================
    // Only boarding takes a place (migration 026). Home visits and grooming
    // ignore boarding capacity and are refused only on days closed by an
    // admin, so they must NOT go through check_booking_availability: a day
    // full of confirmed boarding would wrongly answer "все места заняты".

    const early = await precheckAvailability(supabaseAdmin, selectedServices, data.startDate, data.endDate, visitPlan.slots);
    if (!early.ok) {
      await logRefusal(supabaseAdmin, {
        message: early.error,
        services: selectedServices,
        start: data.startDate,
        end: data.endDate,
        source: 'site',
        phone: data.phone,
      });
      return NextResponse.json({ error: early.error }, { status: 409 });
    }

    // ============================================
    // CLIENT PROFILE
    // ============================================

    // Signed in -> the account's own profile; guest -> a guest profile by
    // phone, never a registered account's (src/lib/client-profile.ts).
    const resolved = await resolveClientProfile(supabaseAdmin, await sessionUserId(), {
      fullName: data.fullName,
      phone: data.phone,
    });
    if (!resolved.ok) {
      return NextResponse.json({ error: resolved.error }, { status: resolved.status });
    }
    const profileId = resolved.profileId;

    // ============================================
    // CHECK FOR EXISTING PET OR CREATE NEW
    // ============================================

    let petId: string;

    const { data: existingPet } = await supabaseAdmin
      .from('pets')
      .select('id')
      .eq('owner_id', profileId)
      .eq('name', data.petName)
      // Tolerate pre-existing duplicate pets (same owner+name) instead of
      // erroring on a multi-row result and creating yet another duplicate.
      .limit(1)
      .maybeSingle();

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

    // Same request sent again (double click, resend): answer with the
    // existing one instead of a second record and a second Telegram message.
    const duplicate = await findOpenDuplicate(supabaseAdmin, profileId, petId, data.startDate, data.endDate);
    if (duplicate) {
      return NextResponse.json({
        success: true,
        bookingId: duplicate,
        bookingRef: duplicate.slice(0, 8).toUpperCase(),
        telegramSent: true,
        duplicate: true,
      });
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
        service_type: primaryService,
        service_types: selectedServices,
        payment_method: data.paymentMethod,
        total_price: totalPrice,
        notes: data.notes || null,
        status: 'pending',
        visit_slots: visitPlan.slots,
        hours_per_day: visitPlan.hoursPerDay,
      })
      .select()
      .single();

    if (bookingError) {
      console.error('Booking creation error:', bookingError);

      // Check if it's an availability error from the trigger
      if (bookingError.message?.includes('not available')) {
        // Refused by the DB trigger (a race the early check could not see).
        await logRefusal(supabaseAdmin, {
          message: bookingError.message,
          services: selectedServices,
          start: data.startDate,
          end: data.endDate,
          source: 'site',
          phone: data.phone,
        });
        return NextResponse.json(
          { error: bookingError.message.replace(/^.*?Booking not available:\s*/i, '') },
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
        serviceType: primaryService,
        serviceTypes: selectedServices,
        totalPrice, // server-computed authoritative price (0 when on request)
        visitsLine: visitPlan.slots
          ? `${formatSlots(visitPlan.slots)} (${formatHours(visitPlan.hoursPerDay ?? 0)} ч/день)`
          : null,
        priceOnRequest,
        petAge: data.petAge ? parseInt(data.petAge, 10) : undefined,
      },
      booking.id
    );
    const keyboard = getInlineKeyboard(booking.id);

    // Get or create forum topic for client
    // This will: 1) Find existing thread, 2) Create new topic if none exists, 3) Fallback to General on error
    const userThreadId = await getOrCreateClientThread(
      supabaseAdmin,
      profileId,
      data.fullName,
      data.phone
    );

    console.log('[BOOKING] Sending notification to thread:', userThreadId || 'general');

    const telegramResult = await sendTelegramNotification({
      text: message,
      replyMarkup: keyboard,
      threadId: userThreadId,
    });

    // The booking is saved but nobody was told about it — the worst silent
    // failure for this business. Raise it (the alert may still reach the chat
    // if only the forum-topic path failed).
    if (!telegramResult.ok) {
      await alertAdmin('booking/notify-admin', telegramResult.error ?? 'unknown', {
        bookingRef: booking.id.slice(0, 8).toUpperCase(),
        dates: `${data.startDate}..${data.endDate}`,
      });
    }

    // Save Telegram message ID
    if (telegramResult.ok && telegramResult.messageId) {
      await supabaseAdmin
        .from('bookings')
        .update({ telegram_message_id: telegramResult.messageId })
        .eq('id', booking.id);
    }

    // Confirm to the client via Telegram if reachable (best-effort)
    await notifyClientBookingCreated(supabaseAdmin, {
      bookingId: booking.id,
      profileId,
      phone: data.phone,
      petName: data.petName,
      serviceType: data.serviceType,
      serviceTypes: selectedServices as ServiceType[],
      visitSlots: visitPlan.slots,
      hoursPerDay: visitPlan.hoursPerDay,
      startDate: data.startDate,
      endDate: data.endDate,
      totalPrice,
    }).catch((e) => console.error('[BOOKING] client notify failed:', e));

    return NextResponse.json({
      success: true,
      bookingId: booking.id,
      bookingRef: booking.id.slice(0, 8).toUpperCase(),
      telegramSent: telegramResult.ok,
    });
  } catch (error) {
    await alertAdmin('booking/create', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// ============================================
// GET BOOKINGS (for authenticated users)
// ============================================

export async function GET() {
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
