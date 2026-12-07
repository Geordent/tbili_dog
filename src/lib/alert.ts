// ============================================
// Ops alerts → admin Telegram chat (server-only, best-effort)
// ============================================
// Silent failures were the main operational blind spot: a booking saved but
// the admin never notified, the expiry cron failing, the calendar running in
// degraded mode. These only reached Vercel logs nobody reads. alertAdmin()
// logs AND posts a short message to the admin chat.
//
// Target: TELEGRAM_ALERT_CHAT_ID (+ optional TELEGRAM_ALERT_THREAD_ID), falling
// back to the admin group and its control topic. Throttled per instance so a
// burst of identical errors produces one message per 10 minutes.
// Never throws; never blocks longer than ~5 s.
// ============================================

const THROTTLE_MS = 10 * 60_000;
const lastSent = new Map<string, number>();

function describe(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** For tests. */
export function _resetAlertThrottle(): void {
  lastSent.clear();
}

/**
 * Report an operational failure. `source` is a short stable tag
 * (e.g. 'booking/notify-admin'); `context` should carry references
 * (booking ref, route), not personal data.
 */
export async function alertAdmin(
  source: string,
  error: unknown,
  context?: Record<string, string | number | boolean | null | undefined>
): Promise<void> {
  const message = describe(error);
  console.error(`[ALERT] ${source}: ${message}`, context ?? '');

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId =
    process.env.TELEGRAM_ALERT_CHAT_ID ||
    process.env.TELEGRAM_ADMIN_GROUP_ID ||
    process.env.TELEGRAM_ADMIN_CHAT_ID;
  if (!token || !chatId) return;

  const key = `${source}|${message.slice(0, 120)}`;
  const now = Date.now();
  if (now - (lastSent.get(key) ?? 0) < THROTTLE_MS) return;
  lastSent.set(key, now);

  const ctxLines = Object.entries(context ?? {})
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `• ${escapeHtml(k)}: ${escapeHtml(String(v))}`)
    .join('\n');
  const text =
    `⚠️ <b>Сбой: ${escapeHtml(source)}</b>\n` +
    `<code>${escapeHtml(message.slice(0, 1500))}</code>` +
    (ctxLines ? `\n${ctxLines}` : '') +
    `\n<i>${new Date().toISOString()} · ${escapeHtml(process.env.VERCEL_ENV || 'local')}</i>`;

  const threadRaw =
    process.env.TELEGRAM_ALERT_THREAD_ID ||
    (process.env.TELEGRAM_ALERT_CHAT_ID ? '' : process.env.TELEGRAM_ADMIN_CONTROL_THREAD_ID) ||
    '';
  const threadId = parseInt(threadRaw, 10);

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        ...(Number.isFinite(threadId) && threadId > 0 ? { message_thread_id: threadId } : {}),
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) console.error('[ALERT] Telegram responded', res.status);
  } catch (e) {
    console.error('[ALERT] could not deliver alert:', describe(e));
  }
}
