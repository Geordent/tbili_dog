// Telegram deep links for the "connect Telegram" button.

/**
 * https://t.me/<bot>?start=<token> -> tg://resolve?domain=<bot>&start=<token>.
 * On phones the tg:// link opens the Telegram app directly; the https link
 * first loaded a t.me page in a new browser tab ("page can't be loaded" for a
 * moment, then the "open in Telegram" prompt). Returns null if not a t.me link.
 */
export function telegramAppLink(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.hostname !== 't.me') return null;
    const domain = u.pathname.replace(/^\/+/, '').split('/')[0];
    if (!/^[A-Za-z0-9_]{3,64}$/.test(domain)) return null;
    const start = u.searchParams.get('start');
    const q = new URLSearchParams({ domain });
    if (start) q.set('start', start);
    return `tg://resolve?${q.toString()}`;
  } catch {
    return null;
  }
}

export function isMobileUserAgent(ua: string): boolean {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
}
