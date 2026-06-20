// ============================================
// API: Public leads (booking requests without registration)
// Anyone can submit. Saves to `leads` and notifies the admin in Telegram.
// Separate from /api/bookings so the authenticated flow stays untouched.
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { LRUCache } from 'lru-cache';
import { z } from 'zod';
import { phoneRegex } from '@/lib/validations';
import { getServices, getAppSettings } from '@/lib/settings';
import { PRICING, type ServiceType } from '@/config/pricing';

// ---- Telegram config (same env as bookings) ----
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN!;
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

function getInlineKeyboard(leadId: string) {
  return {
    inline_keyboard: [
      [{ text: '📞 Связаться', callback_data: `lead_contact_${leadId}` }],
      [{ text: '✅ Оформить бронь', callback_data: `lead_book_${leadId}` }],
      [{ text: '🚫 Закрыть заявку', callback_data: `lead_done_${leadId}` }],
    ],
  };
}

async function notifyAdmin(
  text: string,
  replyMarkup: object
): Promise<{ ok: boolean; messageId?: number }> {
  if (!TELEGRAM_BOT_TOKEN) {
    console.error('[LEAD] Telegram bot token missing');
    return { ok: false };
  }
  const chatId = TELEGRAM_ADMIN_GROUP_ID || TELEGRAM_ADMIN_CHAT_ID;
  if (!chatId) {
    console.error('[LEAD] No Telegram chat configured');
    return { ok: false };
  }
  try {
    const res = await fetch(
      `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          parse_mode: 'MarkdownV2',
          reply_markup: replyMarkup,
        }),
      }
    );
    const result = await res.json();
    if (!result.ok) {
      console.error('[LEAD] Telegram error:', result.description);
      return { ok: false };
    }
    return { ok: true, messageId: result.result.message_id };
  } catch (e) {
    console.error('[LEAD] Telegram send failed:', e);
    return { ok: false };
  }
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
    const parsed = leadSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Проверьте заполнение полей', details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    const data = parsed.data;

    // Resolve services + pricing mode from DB (single source of truth).
    const [services, settings] = await Promise.all([getServices(), getAppSettings()]);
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
    let estimatedPrice: number | null = null;
    if (!isPriceOnRequest && data.startDate && data.endDate) {
      const start = new Date(data.startDate);
      const end = new Date(data.endDate);
      const days = Math.max(1, Math.ceil((end.getTime() - start.getTime()) / 86_400_000) + 1);
      estimatedPrice = chosen.reduce((sum, id) => {
        const svc = activeServices.find((s) => s.id === id);
        return sum + (svc ? Number(svc.price_per_day) * days : 0);
      }, 0);
    }

    const petAge =
      data.petAge !== undefined && data.petAge !== ''
        ? parseInt(String(data.petAge), 10)
        : null;

    // Save the lead.
    const db = adminDb();
    const { data: lead, error } = await db
      .from('leads')
      .insert({
        full_name: data.fullName,
        phone: data.phone,
        telegram_username: data.telegramUsername || null,
        pet_name: data.petName || null,
        pet_breed: data.petBreed || null,
        pet_age: Number.isFinite(petAge as number) ? petAge : null,
        start_date: data.startDate || null,
        end_date: data.endDate || null,
        service_types: chosen,
        is_price_on_request: isPriceOnRequest,
        estimated_price: estimatedPrice,
        notes: data.notes || null,
        status: 'new',
      })
      .select('id')
      .single();

    if (error || !lead) {
      console.error('[LEAD] insert error:', error);
      return NextResponse.json({ error: 'Не удалось сохранить заявку' }, { status: 500 });
    }

    // Build admin message.
    const ref = lead.id.slice(0, 8).toUpperCase();
    const servicesLine = chosen.map((id) => `• ${esc(serviceName(id))}`).join('\n');
    const datesLine =
      data.startDate && data.endDate
        ? `📅 *Даты:* ${esc(fmtDate(data.startDate))} — ${esc(fmtDate(data.endDate))}`
        : '📅 *Даты:* по запросу';
    const priceLine = isPriceOnRequest
      ? '💰 *Цена:* по договорённости'
      : `💰 *Ориентир:* ${esc(estimatedPrice ?? 0)} GEL`;
    const petLine = data.petName
      ? `🐾 *Питомец:* ${esc(data.petName)}${data.petBreed ? ` \\(${esc(data.petBreed)}\\)` : ''}`
      : '';
    const tgLine = data.telegramUsername
      ? `\n• Telegram: @${esc(data.telegramUsername.replace(/^@/, ''))}`
      : '';

    const message = `🔔 *НОВАЯ ЗАЯВКА* \\#${esc(ref)}

👤 *КЛИЕНТ:*
• Имя: ${esc(data.fullName)}
• Телефон: \`${esc(data.phone)}\`${tgLine}
${petLine ? petLine + '\n' : ''}
🛎️ *Услуги:*
${servicesLine}

${datesLine}
${priceLine}
${data.notes ? `\n💬 *Комментарий:* ${esc(data.notes)}` : ''}`;

    const tg = await notifyAdmin(message, getInlineKeyboard(lead.id));
    if (tg.ok && tg.messageId) {
      await db.from('leads').update({ telegram_message_id: tg.messageId }).eq('id', lead.id);
    }

    return NextResponse.json({
      success: true,
      leadRef: ref,
      isPriceOnRequest,
      estimatedPrice,
    });
  } catch (error) {
    console.error('[LEAD] API error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
