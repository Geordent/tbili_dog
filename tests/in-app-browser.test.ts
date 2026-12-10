import { describe, it, expect } from 'vitest';
import { isTelegramInAppBrowser } from '@/lib/in-app-browser';

describe('isTelegramInAppBrowser', () => {
  it('detects Telegram in the user agent', () => {
    expect(
      isTelegramInAppBrowser('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36 Telegram-Android/10.6.0')
    ).toBe(true);
    expect(isTelegramInAppBrowser('Mozilla/5.0 (iPhone) Telegram')).toBe(true);
  });

  it('detects the injected webview object', () => {
    expect(isTelegramInAppBrowser('Mozilla/5.0 (iPhone) AppleWebKit Mobile', { TelegramWebview: {} })).toBe(true);
    expect(isTelegramInAppBrowser('Mozilla/5.0 (iPhone) AppleWebKit Mobile', { TelegramWebviewProxy: {} })).toBe(true);
  });

  it('is false in a regular browser', () => {
    expect(isTelegramInAppBrowser('Mozilla/5.0 (iPhone) AppleWebKit Version/17 Mobile Safari/604.1', {})).toBe(false);
    expect(isTelegramInAppBrowser('Mozilla/5.0 Chrome/120 Safari/537.36')).toBe(false);
    expect(isTelegramInAppBrowser(null, null)).toBe(false);
    expect(isTelegramInAppBrowser(undefined)).toBe(false);
  });
});
