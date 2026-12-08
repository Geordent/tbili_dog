import { describe, it, expect, vi } from 'vitest';

vi.mock('botid/server', () => ({ checkBotId: vi.fn() }));

import { checkBotId } from 'botid/server';
import { fakeRef, hashIp, isBotRequest, isHoneypotFilled, normalizePhoneForLimit } from '@/lib/form-guard';

describe('form-guard', () => {
  it('honeypot: only a filled field counts', () => {
    expect(isHoneypotFilled({ website: '' })).toBe(false);
    expect(isHoneypotFilled({ website: '   ' })).toBe(false);
    expect(isHoneypotFilled({})).toBe(false);
    expect(isHoneypotFilled(null)).toBe(false);
    expect(isHoneypotFilled({ website: 'http://spam' })).toBe(true);
  });

  it('phones in different formats are one phone', () => {
    expect(normalizePhoneForLimit('+995 555 12-34-56')).toBe('995555123456');
    expect(normalizePhoneForLimit('+995555123456')).toBe('995555123456');
    expect(normalizePhoneForLimit('12')).toBeNull();
    expect(normalizePhoneForLimit(undefined)).toBeNull();
  });

  it('IP is hashed with a salt and never stored raw', () => {
    const h = hashIp('1.2.3.4', 'salt')!;
    expect(h).toMatch(/^[0-9a-f]{32}$/);
    expect(h).not.toContain('1.2.3.4');
    expect(hashIp('1.2.3.4', 'other')).not.toBe(h);
    expect(hashIp('unknown', 'salt')).toBeNull();
  });

  it('fake reference looks like a real one', () => {
    expect(fakeRef()).toMatch(/^[0-9A-F]{8}$/);
  });

  it('BotID: blocks bots, lets verified bots and errors through', async () => {
    const m = vi.mocked(checkBotId);
    m.mockResolvedValueOnce({ isBot: true, isHuman: false, isVerifiedBot: false, bypassed: false });
    expect(await isBotRequest()).toBe(true);
    m.mockResolvedValueOnce({ isBot: false, isHuman: true, isVerifiedBot: false, bypassed: false });
    expect(await isBotRequest()).toBe(false);
    m.mockResolvedValueOnce({ isBot: true, isHuman: false, isVerifiedBot: true, bypassed: false });
    expect(await isBotRequest()).toBe(false);
    m.mockRejectedValueOnce(new Error('network'));
    expect(await isBotRequest()).toBe(false);
  });
});
