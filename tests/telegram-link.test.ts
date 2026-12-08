import { describe, it, expect } from 'vitest';
import { isMobileUserAgent, telegramAppLink } from '@/lib/telegram-link';

describe('telegramAppLink', () => {
  it('turns a t.me start link into a tg:// app link', () => {
    expect(telegramAppLink('https://t.me/TbiliDogBot?start=b6782f66-8a5e-419c-96db-5634347bbd55')).toBe(
      'tg://resolve?domain=TbiliDogBot&start=b6782f66-8a5e-419c-96db-5634347bbd55'
    );
    expect(telegramAppLink('https://t.me/TbiliDogBot')).toBe('tg://resolve?domain=TbiliDogBot');
  });
  it('rejects anything else', () => {
    expect(telegramAppLink('https://evil.example/TbiliDogBot?start=x')).toBeNull();
    expect(telegramAppLink('not a url')).toBeNull();
    expect(telegramAppLink('https://t.me/a?start=x')).toBeNull();
  });
});

describe('isMobileUserAgent', () => {
  it('detects phones', () => {
    expect(isMobileUserAgent('Mozilla/5.0 (Linux; Android 14; SM-S918B) Mobile Safari/537.36')).toBe(true);
    expect(isMobileUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')).toBe(true);
    expect(isMobileUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130')).toBe(false);
  });
});
