// ============================================
// Telegram bot token: DB (encrypted, replaceable from /admin) with env fallback.
// Server-only. Never log or return the token.
// ============================================
// Source order: app_secrets.telegram_bot_token (decrypted with SECRETS_ENC_KEY)
// -> env TELEGRAM_BOT_TOKEN. Cached briefly per instance; callTelegram()
// re-reads once on 401 so warm instances pick up a replaced token at once.
// ============================================

import { createClient } from '@supabase/supabase-js';
import { decryptSecret } from '@/lib/secret-box';

const TTL_MS = 15_000;
let cache: { token: string | null; source: TokenSource; at: number } | null = null;

export type TokenSource = 'db' | 'env' | 'none';

function db() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

const TOKEN_RE = /^(\d{5,15}):[A-Za-z0-9_-]{30,}$/;

export function isValidBotTokenFormat(token: string): boolean {
  return TOKEN_RE.test(token.trim());
}

/** Numeric bot id (the part before ':'), or null. */
export function botIdFromToken(token: string | null | undefined): number | null {
  const m = (token ?? '').trim().match(/^(\d{5,15}):/);
  return m ? Number(m[1]) : null;
}

export function invalidateBotToken(): void {
  cache = null;
}

async function loadFromDb(): Promise<string | null> {
  const key = process.env.SECRETS_ENC_KEY;
  if (!key || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  try {
    const { data } = await db()
      .from('app_secrets')
      .select('value_enc')
      .eq('key', 'telegram_bot_token')
      .maybeSingle();
    if (!data?.value_enc) return null;
    const token = decryptSecret(data.value_enc as string, key);
    if (!token) console.error('[BOT TOKEN] stored token cannot be decrypted (SECRETS_ENC_KEY changed?) — using env');
    return token;
  } catch (e) {
    console.error('[BOT TOKEN] DB read failed — using env:', e instanceof Error ? e.message : e);
    return null;
  }
}

export async function getBotTokenWithSource(): Promise<{ token: string | null; source: TokenSource }> {
  if (cache && Date.now() - cache.at < TTL_MS) return { token: cache.token, source: cache.source };
  const fromDb = await loadFromDb();
  const env = process.env.TELEGRAM_BOT_TOKEN || null;
  const token = fromDb ?? env;
  const source: TokenSource = fromDb ? 'db' : env ? 'env' : 'none';
  cache = { token, source, at: Date.now() };
  return { token, source };
}

export async function getBotToken(): Promise<string | null> {
  return (await getBotTokenWithSource()).token;
}

/**
 * Call a Telegram Bot API method with the current token. On 401 (token was
 * just replaced elsewhere) re-reads the token once and retries.
 */
export async function callTelegram<T = unknown>(
  method: string,
  body: Record<string, unknown>,
  timeoutMs = 8000
): Promise<{ ok: boolean; result?: T; description?: string; error_code?: number }> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getBotToken();
    if (!token) return { ok: false, description: 'Telegram bot token is not configured' };
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean; result?: T; description?: string; error_code?: number;
      };
      if (json.error_code === 401 && attempt === 0) {
        invalidateBotToken();
        continue;
      }
      return { ok: Boolean(json.ok), result: json.result, description: json.description, error_code: json.error_code };
    } catch (e) {
      return { ok: false, description: e instanceof Error ? e.message : String(e) };
    }
  }
  return { ok: false, description: 'Unauthorized' };
}
