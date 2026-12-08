// ============================================
// API: Telegram bot token (admin only)
// GET  — status: where the token comes from, bot username, webhook health.
//        Never returns the token.
// POST — { token } replace it (BotFather /revoke -> paste). See
//        lib/bot-token-rotation.ts for the exact, all-or-nothing order.
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { getAdminContext } from '@/lib/admin';
import { getBotTokenWithSource, invalidateBotToken, botIdFromToken, callTelegram } from '@/lib/bot-token';
import { encryptSecret } from '@/lib/secret-box';
import { rotateBotToken } from '@/lib/bot-token-rotation';

function adminDb() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

async function tgGet<T>(token: string, method: string): Promise<T | null> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      signal: AbortSignal.timeout(8000),
    });
    const json = (await res.json()) as { ok: boolean; result?: T };
    return json.ok ? (json.result ?? null) : null;
  } catch {
    return null;
  }
}

export async function GET() {
  if (!(await getAdminContext())) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { token, source } = await getBotTokenWithSource();
  const encryptionConfigured = Boolean(process.env.SECRETS_ENC_KEY);
  const { data: row } = await adminDb()
    .from('app_secrets')
    .select('updated_at')
    .eq('key', 'telegram_bot_token')
    .maybeSingle();

  if (!token) {
    return NextResponse.json({ source, encryptionConfigured, working: false, updatedAt: row?.updated_at ?? null });
  }
  const [me, hook] = await Promise.all([
    tgGet<{ id: number; username: string }>(token, 'getMe'),
    tgGet<{ url: string; pending_update_count: number; last_error_message?: string; last_error_date?: number }>(
      token,
      'getWebhookInfo'
    ),
  ]);
  return NextResponse.json({
    source,
    encryptionConfigured,
    working: Boolean(me),
    botId: botIdFromToken(token),
    botUsername: me?.username ?? null,
    webhookUrl: hook?.url ?? null,
    pendingUpdates: hook?.pending_update_count ?? null,
    lastError: hook?.last_error_message ?? null,
    updatedAt: row?.updated_at ?? null,
  });
}

export async function POST(request: NextRequest) {
  const admin = await getAdminContext();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const encKey = process.env.SECRETS_ENC_KEY;
  if (!encKey) {
    return NextResponse.json(
      { error: 'Сначала один раз добавьте SECRETS_ENC_KEY в настройки Vercel (см. инструкцию) и сделайте Redeploy' },
      { status: 400 }
    );
  }
  const parsed = z.object({ token: z.string().max(200) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Вставьте токен' }, { status: 400 });

  const origin = new URL(request.url).origin;
  if (!origin.startsWith('https://')) {
    return NextResponse.json({ error: 'Замена токена работает только на боевом сайте (https)' }, { status: 400 });
  }

  const { token: currentToken } = await getBotTokenWithSource();
  const result = await rotateBotToken(parsed.data.token, {
    fetchFn: fetch,
    currentToken,
    webhookUrl: `${origin}/api/telegram/forum`,
    webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET || '',
    save: async (token) => {
      const { error } = await adminDb()
        .from('app_secrets')
        .upsert({
          key: 'telegram_bot_token',
          value_enc: encryptSecret(token, encKey),
          updated_at: new Date().toISOString(),
          updated_by: admin.profileId,
        });
      if (error) throw new Error(error.message);
    },
  });

  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });

  invalidateBotToken();
  // Audit note in the admin group (sent with the NEW token).
  const chatId = process.env.TELEGRAM_ADMIN_GROUP_ID || process.env.TELEGRAM_ADMIN_CHAT_ID;
  const thread = parseInt(process.env.TELEGRAM_ADMIN_CONTROL_THREAD_ID || '', 10);
  if (chatId) {
    await callTelegram('sendMessage', {
      chat_id: chatId,
      text:
        `🔑 Токен бота @${result.botUsername} заменён через админку сайта.\n` +
        `Кто: ${admin.fullName || 'администратор'}\nВебхук: ${result.webhookUrl ?? 'нет'}` +
        (result.warning ? `\n⚠️ ${result.warning}` : ''),
      ...(Number.isFinite(thread) && thread > 0 ? { message_thread_id: thread } : {}),
    });
  }
  return NextResponse.json(result);
}
