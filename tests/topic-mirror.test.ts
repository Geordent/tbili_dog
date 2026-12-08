import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

// Capture every Telegram API call instead of sending it.
const sent: { method: string; body: Record<string, unknown> }[] = [];
let dmOk = true;
vi.mock('@/lib/bot-token', () => ({
  callTelegram: async (method: string, body: Record<string, unknown>) => {
    sent.push({ method, body });
    const toGroup = body.chat_id === -1001234567890;
    return toGroup || dmOk ? { ok: true } : { ok: false, description: 'Forbidden: bot was blocked by the user' };
  },
}));

beforeAll(() => {
  process.env.TELEGRAM_ADMIN_GROUP_ID = '-1001234567890';
  process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'dummy';
});
beforeEach(() => {
  sent.length = 0;
  dmOk = true;
});

type Tables = Record<string, Record<string, unknown>[]>;

/** Tiny supabase stand-in: select/eq/limit/single/maybeSingle over arrays. */
function fakeDb(tables: Tables) {
  return {
    from(name: string) {
      const filters: [string, unknown][] = [];
      const pick = () => (tables[name] ?? []).find((r) => filters.every(([c, v]) => r[c] === v)) ?? null;
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => {
          filters.push([c, v]);
          return q;
        },
        limit: () => q,
        single: async () => ({ data: pick() }),
        maybeSingle: async () => ({ data: pick() }),
      };
      return q;
    },
  };
}

const base = (): Tables => ({
  bookings: [{ id: 'b1234567-0000-0000-0000-000000000000', user_id: 'p1', status: 'pending' }],
  profiles: [{ id: 'p1', telegram_user_id: 777, phone: '+995555123456' }],
  telegram_threads: [{ thread_id: 42, profile_id: 'p1', phone: '995555123456', telegram_user_id: 777 }],
});

describe('copy of client notifications into the client topic', () => {
  it('rejection with a reason: DM to the client and the same text in their topic', async () => {
    const { notifyClientBookingStatus } = await import('@/lib/telegram-notify');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ok = await notifyClientBookingStatus(fakeDb(base()) as any, 'b1234567-0000-0000-0000-000000000000', 'rejected', 'Нет мест');
    expect(ok).toBe(true);
    expect(sent.map((s) => s.body.chat_id)).toEqual([777, -1001234567890]);
    const copy = sent[1].body;
    expect(copy.message_thread_id).toBe(42);
    expect(String(copy.text)).toContain('Клиенту отправлено');
    expect(String(copy.text)).toContain('Причина: Нет мест');
    expect(copy.disable_notification).toBe(true);
  }, 30_000);

  it('client blocked the bot: the topic copy says it was NOT delivered', async () => {
    dmOk = false;
    const { notifyClientBookingStatus } = await import('@/lib/telegram-notify');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ok = await notifyClientBookingStatus(fakeDb(base()) as any, 'b1234567-0000-0000-0000-000000000000', 'confirmed');
    expect(ok).toBe(false);
    expect(String(sent[1].body.text)).toContain('НЕ доставлено');
  });

  it('topic found by the profile phone when the thread is not linked to the profile', async () => {
    const t = base();
    t.telegram_threads = [{ thread_id: 55, profile_id: null, phone: '995555123456', telegram_user_id: 777 }];
    const { notifyClientBookingDates } = await import('@/lib/telegram-notify');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await notifyClientBookingDates(fakeDb(t) as any, 'b1234567-0000-0000-0000-000000000000', { start: '2031-05-01', end: '2031-05-03' }, { start: '2031-05-02', end: '2031-05-04' });
    expect(sent.at(-1)?.body.message_thread_id).toBe(55);
    expect(String(sent.at(-1)?.body.text)).toContain('Даты брони изменены');
  });

  it('no topic: nothing is posted to the group, the DM still goes out', async () => {
    const t = base();
    t.telegram_threads = [];
    t.profiles = [{ id: 'p1', telegram_user_id: 777, phone: null }];
    const { notifyClientBookingStatus } = await import('@/lib/telegram-notify');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await notifyClientBookingStatus(fakeDb(t) as any, 'b1234567-0000-0000-0000-000000000000', 'confirmed')).toBe(true);
    expect(sent.map((s) => s.body.chat_id)).toEqual([777]);
  });
});
