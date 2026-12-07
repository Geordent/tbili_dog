// ============================================
// Replace the Telegram bot token (server-only). Pure flow with injected I/O
// so it is unit-tested without Telegram or a database.
// Order: format -> same bot id as now -> getMe with the new token -> save ->
// setWebhook (same URL + secret) -> getWebhookInfo. Nothing is saved unless
// Telegram accepted the new token. If only the webhook step fails, the token
// is still saved (the old one is revoked anyway) and a warning is returned.
// ============================================

import { botIdFromToken, isValidBotTokenFormat } from '@/lib/bot-token';

export const WEBHOOK_ALLOWED_UPDATES = ['message', 'callback_query', 'edited_message'];

export interface RotateDeps {
  fetchFn: typeof fetch;
  currentToken: string | null;
  webhookUrl: string;
  webhookSecret: string;
  save: (token: string) => Promise<void>;
}

export type RotateResult =
  | {
      ok: true;
      botUsername: string;
      webhookUrl: string | null;
      pendingUpdates: number | null;
      warning?: string;
    }
  | { ok: false; error: string };

async function tg<T>(
  fetchFn: typeof fetch,
  token: string,
  method: string,
  body?: Record<string, unknown>
): Promise<{ ok: boolean; result?: T; description?: string }> {
  try {
    const res = await fetchFn(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(10_000),
    });
    return (await res.json()) as { ok: boolean; result?: T; description?: string };
  } catch (e) {
    return { ok: false, description: e instanceof Error ? e.message : String(e) };
  }
}

export async function rotateBotToken(rawToken: string, deps: RotateDeps): Promise<RotateResult> {
  const token = rawToken.trim();
  if (!isValidBotTokenFormat(token)) {
    return { ok: false, error: 'Это не похоже на токен бота. Он выглядит так: 123456789:AA… (скопируйте целиком из BotFather)' };
  }
  if (!deps.webhookSecret) {
    return { ok: false, error: 'Не задан TELEGRAM_WEBHOOK_SECRET в Vercel, без него вебхук небезопасен' };
  }

  const newId = botIdFromToken(token);
  const currentId = botIdFromToken(deps.currentToken);
  if (currentId && newId !== currentId) {
    return {
      ok: false,
      error: `Это токен другого бота (id ${newId}, а сейчас подключён ${currentId}). Нужен новый токен того же бота: BotFather → /revoke.`,
    };
  }
  if (deps.currentToken && token === deps.currentToken.trim()) {
    return { ok: false, error: 'Этот токен уже используется' };
  }

  const me = await tg<{ id: number; username: string }>(deps.fetchFn, token, 'getMe');
  if (!me.ok || !me.result) {
    return { ok: false, error: 'Telegram не принял этот токен. Проверьте, что скопировали последний токен из BotFather.' };
  }
  if (me.result.id !== newId) {
    return { ok: false, error: 'Telegram вернул другой id бота, токен не сохранён' };
  }

  try {
    await deps.save(token);
  } catch {
    return { ok: false, error: 'Не удалось сохранить токен в базе, ничего не изменено' };
  }

  const set = await tg(deps.fetchFn, token, 'setWebhook', {
    url: deps.webhookUrl,
    secret_token: deps.webhookSecret,
    allowed_updates: WEBHOOK_ALLOWED_UPDATES,
    drop_pending_updates: false,
  });
  const info = await tg<{ url: string; pending_update_count: number; last_error_message?: string }>(
    deps.fetchFn,
    token,
    'getWebhookInfo'
  );

  const warning = !set.ok
    ? `Токен сохранён, но вебхук не обновился: ${set.description ?? 'ошибка Telegram'}. Нажмите «Заменить» ещё раз или запустите scripts/set-webhook.`
    : info.result && info.result.url !== deps.webhookUrl
      ? `Токен сохранён, но вебхук указывает на ${info.result.url || 'пустой адрес'}`
      : undefined;

  return {
    ok: true,
    botUsername: me.result.username,
    webhookUrl: info.result?.url ?? null,
    pendingUpdates: info.result?.pending_update_count ?? null,
    ...(warning ? { warning } : {}),
  };
}
