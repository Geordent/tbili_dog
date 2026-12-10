// ============================================
// API: Public booking requests (no registration required)
// Anyone can submit; creates a PENDING booking (a request) that shows in the
// admin calendar ("ожидает") but does not take a place until an admin
// confirms it (migration 024). Negotiable price stores 0 and is shown as
// "по договорённости". Admin confirms/rejects in Telegram.
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { visitBusyReason } from '@/lib/booking-db-error';
import { logRefusal } from '@/lib/refusals';
import { createClient } from '@supabase/supabase-js';
import { LRUCache } from 'lru-cache';
import { z } from 'zod';
import { phoneRegex } from '@/lib/validations';
import { getServices, getAppSettings, getPricingConfig, getPricePeriods } from '@/lib/settings';
import { quoteOrder } from '@/lib/pricing-calc';
import { checkVisitPlan, formatHours, formatSlots } from '@/lib/visit-slots';
import { PRICING, type ServiceType } from '@/config/pricing';
import { validateStayDates, STAY_DATE_MESSAGES } from '@/lib/booking-dates';
import { alertAdmin } from '@/lib/alert';
import { callTelegram } from '@/lib/bot-token';
import { resolveClientProfile, sessionUserId } from '@/lib/client-profile';
import {
  fakeRef,
  findOpenDuplicate,
  isBotRequest,
  isHoneypotFilled,
  LIMIT_MESSAGES,
  registerSubmission,
} from '@/lib/form-guard';

// ---- Telegram config (same env as bookings) ----
const TELEGRAM_ADMIN_CHAT_ID = process.env.TELEGRAM_ADMIN_CHAT_ID!;
const TELEGRAM_ADMIN_GROUP_ID = process.env.TELEGRAM_ADMIN_GROUP_ID;

// ---- Rate limit: max 5 leads/min per IP ----
const leadRateLimit = new LRUCache<string, number[]>({ max: 5000, ttl: 60_000 });

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (leadRateLimit.get(ip) || []).filter((t) => now - t < 60_000);
  if (recent.length >= 5) return true;
  recent.push(now);
  leadRateLimit.set(ip, recent);
  return false;
}

function getClientIp(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  return request.headers.get('x-real-ip') || 'unknown';
}

function adminDb() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

// ---- Validation ----
const leadSchema = z.object({
  fullName: z.string().trim().min(1).max(100),
  phone: z.string().trim().regex(phoneRegex, 'Invalid phone'),
  telegramUsername: z.string().trim().max(64).optional().or(z.literal('')),
  petName: z.string().trim().max(100).optional().or(z.literal('')),
  petBreed: z.string().trim().max(100).optional().or(z.literal('')),
  petAge: z.union([z.number(), z.string()]).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
  serviceTypes: z.array(z.enum(['hotel', 'daycare', 'grooming'])).min(1, 'Pick at least one service'),
  // Home visits: checked by checkVisitPlan (src/lib/visit-slots.ts).
  visitSlots: z.array(z.object({ start: z.string().max(5), end: z.string().max(5) })).max(8).optional(),
  notes: z.string().trim().max(2000).optional().or(z.literal('')),
});

// ---- Telegram helpers (MarkdownV2) ----
function esc(text: string | number): string {
  return String(text).replace(/[_*[\]()~`>#+=|{}.!-]/g, '\\$&');
}

function fmtDate(dateStr: string): string {
  const d = new Date(dateStr);
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function serviceName(id: ServiceType): string {
  return PRICING.services[id]?.nameRu ?? id;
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

async function notifyAdmin(
  text: string,
  replyMarkup: object
): Promise<{ ok: boolean; messageId?: number }> {
  const chatId = TELEGRAM_ADMIN_GROUP_ID || TELEGRAM_ADMIN_CHAT_ID;
  if (!chatId) {
    console.error('[LEAD] No Telegram chat configured');
    return { ok: false };
  }
  const result = await callTelegram<{ message_id: number }>('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'MarkdownV2',
    reply_markup: replyMarkup,
  });
  if (!result.ok) {
    console.error('[LEAD] Telegram error:', result.description);
    return { ok: false };
  }
  return { ok: true, messageId: result.result?.message_id };
}

// ---- Handler ----
export async function POST(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    if (isRateLimited(ip)) {
      return NextResponse.json(
        { error: 'Слишком много заявок. Попробуйте через минуту.' },
        { status: 429 }
      );
    }

    const body = await request.json();

    // Anti-spam (src/lib/form-guard.ts). A filled honeypot gets a fake success
    // so the bot does not learn it was dropped.
    if (isHoneypotFilled(body)) {
      console.warn('[LEAD] honeypot filled, dropped');
      return NextResponse.json({ success: true, bookingRef: fakeRef(), isPriceOnRequest: true, estimatedPrice: null });
    }
    if (await isBotRequest()) {
      return NextResponse.json({ error: 'Запрос отклонён. Обновите страницу и попробуйте ещё раз.' }, { status: 403 });
    }

    const parsed = leadSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Проверьте заполнение полей', details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    const data = parsed.data;

    // Resolve services + pricing mode from DB (single source of truth).
    const [services, settings, pricingConfig, pricePeriods] = await Promise.all([
      getServices(),
      getAppSettings(),
      getPricingConfig(),
      getPricePeriods(),
    ]);
    const activeServices = services.filter((s) => s.active);
    const activeIds = new Set(activeServices.map((s) => s.id));

    // Keep only services that are currently active.
    const chosen = data.serviceTypes.filter((id) => activeIds.has(id));
    if (chosen.length === 0) {
      return NextResponse.json(
        { error: 'Выбранные услуги недоступны' },
        { status: 400 }
      );
    }

    // Negotiable price if global mode is on_request OR any chosen service is flagged.
    const globalOnRequest = settings.pricingMode === 'on_request';
    const anyServiceOnRequest = chosen.some(
      (id) => activeServices.find((s) => s.id === id)?.price_on_request
    );
    const isPriceOnRequest = globalOnRequest || anyServiceOnRequest;

    // Estimate price only when fixed pricing applies and dates are given.
    // Same quote as the form and /api/bookings (seasonal periods + week
    // discount; the old per-day sum here ignored the week discount).
    // Home visits: not together with boarding, valid times, minimum hours.
    const visitPlan = checkVisitPlan(chosen, data.visitSlots, pricingConfig.services.daycare.minDays, pricingConfig.services.daycare.minVisitMinutes);
    if (!visitPlan.ok) {
      return NextResponse.json({ error: visitPlan.error }, { status: 400 });
    }

    let estimatedPrice: number | null = null;
    if (!isPriceOnRequest && data.startDate && data.endDate) {
      estimatedPrice = quoteOrder(chosen, data.startDate, data.endDate, pricingConfig, pricePeriods, {
        hoursPerDay: visitPlan.hoursPerDay ?? undefined,
      }).total;
    }

    const petAge =
      data.petAge !== undefined && data.petAge !== ''
        ? parseInt(String(data.petAge), 10)
        : null;

    // A booking request needs dates.
    if (!data.startDate || !data.endDate) {
      return NextResponse.json({ error: 'Укажите даты заезда и выезда' }, { status: 400 });
    }
    // Same rules as /api/bookings: real dates, end >= start, not in the past
    // (previously missing here, so a lead could back-date a hold), bounded length.
    const dateError = validateStayDates(data.startDate, data.endDate);
    if (dateError) {
      return NextResponse.json({ error: STAY_DATE_MESSAGES[dateError] }, { status: 400 });
    }

    const db = adminDb();

    // Database-side limit per phone and per IP (migration 025).
    const limit = await registerSubmission(db, 'lead', ip, data.phone);
    if (limit !== 'ok') {
      return NextResponse.json({ error: LIMIT_MESSAGES[limit] }, { status: 429 });
    }

    // Signed in -> the account's own profile; guest -> a guest profile by
    // phone, never a registered account's (src/lib/client-profile.ts).
    const resolved = await resolveClientProfile(db, await sessionUserId(), {
      fullName: data.fullName,
      phone: data.phone,
      telegramUsername: data.telegramUsername || null,
    });
    if (!resolved.ok) {
      return NextResponse.json({ error: resolved.error }, { status: resolved.status });
    }
    const profileId = resolved.profileId;

    // Pet (reused by name under this profile).
    const petName = data.petName || 'Питомец';
    let petId: string;
    const { data: existingPet } = await db
      .from('pets')
      .select('id')
      .eq('owner_id', profileId)
      .eq('name', petName)
      .maybeSingle();
    if (existingPet) {
      petId = existingPet.id;
    } else {
      const { data: np, error: petErr } = await db
        .from('pets')
        .insert({
          owner_id: profileId,
          name: petName,
          breed: data.petBreed || null,
          age: Number.isFinite(petAge as number) ? petAge : null,
        })
        .select('id')
        .single();
      if (petErr || !np) {
        console.error('[BOOKING] pet error:', petErr);
        return NextResponse.json({ error: 'Не удалось сохранить питомца' }, { status: 500 });
      }
      petId = np.id;
    }

    // Same request sent again (double click, resend): answer with the
    // existing one instead of a second record and a second Telegram message.
    const duplicate = await findOpenDuplicate(db, profileId, petId, data.startDate, data.endDate);
    if (duplicate) {
      return NextResponse.json({
        success: true,
        bookingRef: duplicate.slice(0, 8).toUpperCase(),
        isPriceOnRequest,
        estimatedPrice,
        duplicate: true,
      });
    }

    // Pending booking ("ожидает"): a request, it does NOT hold the dates
    // (migration 024, only confirmed bookings count toward capacity). The
    // trigger still refuses days that are already full or closed, and confirming
    // re-checks capacity. Negotiable price stores 0 ("по договорённости").
    const totalPrice = isPriceOnRequest ? 0 : estimatedPrice ?? 0;
    const { data: booking, error: bErr } = await db
      .from('bookings')
      .insert({
        user_id: profileId,
        pet_id: petId,
        start_date: data.startDate,
        end_date: data.endDate,
        service_type: chosen[0],
        service_types: chosen,
        payment_method: 'cash',
        total_price: totalPrice,
        status: 'pending',
        notes: data.notes || null,
        visit_slots: visitPlan.slots,
        hours_per_day: visitPlan.hoursPerDay,
      })
      .select('id')
      .single();

    if (bErr || !booking) {
      const m = (bErr?.message || '').toLowerCase();
      const busy = visitBusyReason(bErr?.message);
      const closed = m.includes('закрыт');
      const noSpots = closed || m.includes('not available') || m.includes('заняты');
      console.error('[BOOKING] insert error:', bErr);
      if (noSpots) {
        await logRefusal(db, {
          message: bErr?.message,
          services: chosen,
          start: data.startDate,
          end: data.endDate,
          source: 'lead',
          phone: data.phone,
        });
      }
      return NextResponse.json(
        {
          error: busy
            ? busy
            : closed
            ? 'На выбранные даты приём закрыт'
            : noSpots
              ? 'На выбранные даты нет свободных мест'
              : 'Не удалось создать бронь',
        },
        { status: noSpots ? 409 : 500 }
      );
    }

    // Build admin message.
    const ref = booking.id.slice(0, 8).toUpperCase();
    const servicesLine = chosen.map((id) => `• ${esc(serviceName(id))}`).join('\n');
    const priceLine = isPriceOnRequest
      ? '💰 *Цена:* по договорённости'
      : `💰 *Сумма:* ${esc(totalPrice)} GEL`;
    const petLine = data.petName
      ? `🐾 *Питомец:* ${esc(data.petName)}${data.petBreed ? ` \\(${esc(data.petBreed)}\\)` : ''}`
      : '';
    const tgLine = data.telegramUsername
      ? `\n• Telegram: @${esc(data.telegramUsername.replace(/^@/, ''))}`
      : '';

    const message = `🔔 *НОВАЯ БРОНЬ \\(ожидает\\)* \\#${esc(ref)}

👤 *КЛИЕНТ:*
• Имя: ${esc(data.fullName)}
• Телефон: \`${esc(data.phone)}\`${tgLine}
${petLine ? petLine + '\n' : ''}
🛎️ *Услуги:*
${servicesLine}

📅 *Даты:* ${esc(fmtDate(data.startDate))} \\- ${esc(fmtDate(data.endDate))}
${visitPlan.slots ? `🏠 *Визиты:* ${esc(`${formatSlots(visitPlan.slots)} (${formatHours(visitPlan.hoursPerDay ?? 0)} ч/день)`)}\n` : ''}${priceLine}
${data.notes ? `\n💬 *Комментарий:* ${esc(data.notes)}` : ''}`;

    const tg = await notifyAdmin(message, getInlineKeyboard(booking.id));
    if (!tg.ok) {
      await alertAdmin('lead/notify-admin', 'Telegram notification failed', {
        bookingRef: ref,
        dates: `${data.startDate}..${data.endDate}`,
      });
    }
    if (tg.ok && tg.messageId) {
      await db.from('bookings').update({ telegram_message_id: tg.messageId }).eq('id', booking.id);
    }

    return NextResponse.json({
      success: true,
      bookingRef: ref,
      isPriceOnRequest,
      estimatedPrice,
    });
  } catch (error) {
    await alertAdmin('lead/create', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
