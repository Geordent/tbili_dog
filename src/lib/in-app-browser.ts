// Telegram's built-in browser cannot finish a Google sign-in: the flow starts
// there but returns in another browser, and the one-time code (PKCE verifier)
// stored at the start is not found. We warn the client before they press the
// Google button and, if it still happens, from /auth/callback.

/** True inside the Telegram in-app browser (user agent or the injected webview object). */
export function isTelegramInAppBrowser(
  userAgent: string | null | undefined,
  win?: object | null
): boolean {
  if (/telegram/i.test(userAgent ?? '')) return true;
  if (win && ('TelegramWebview' in win || 'TelegramWebviewProxy' in win)) return true;
  return false;
}
