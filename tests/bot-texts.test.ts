import { describe, it, expect } from 'vitest';
import { pickBotLang, firstMessageReply } from '@/lib/bot-texts';

describe('bot texts', () => {
  it('picks the language from the Telegram language code', () => {
    expect(pickBotLang('ru')).toBe('ru');
    expect(pickBotLang('ka')).toBe('ka');
    expect(pickBotLang('en-US')).toBe('en');
    expect(pickBotLang('uk')).toBe('ru');
    expect(pickBotLang('de')).toBe('en');
    expect(pickBotLang(undefined)).toBe('en');
  });
  it('has a non-empty first-message reply in every language', () => {
    for (const l of ['ru', 'ka', 'en', 'fr', undefined]) {
      expect(firstMessageReply(l as string | undefined).length).toBeGreaterThan(20);
    }
  });
});
