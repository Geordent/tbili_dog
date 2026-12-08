// Stale request buttons and visit times in client messages.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const sent: { method: string; body: Record<string, unknown> }[] = [];
vi.mock('@/lib/bot-token', () => ({
  callTelegram: async (method: string, body: Record<string, unknown>) => {
    sent.push({ method, body });
    return { ok: true, result: { message_id: 1 } };
  },
}));

// Current status of the booking the buttons belong to.
let status = 'cancelled';
const fakeDb = {
  from() {
    const q = {
      select: () => q,
      eq: () => q,
      in: () => q,
      update: () => q,
      limit: () => q,
      single: async () => ({ data: { id: 'b1', status, telegram_message_id: 653 } }),
      maybeSingle: async () => ({ data: { id: 'b1', status, telegram_message_id: 653 } }),
    };
    return q;
  },
};
vi.mock('@/lib/bot/shared', async (orig) => ({
  ...(await orig<typeof import('@/lib/bot/shared')>()),
  getSupabaseAdmin: () => fakeDb,
}));
vi.mock('@/lib/bot/transitions', async (orig) => ({
  ...(await orig<typeof import('@/lib/bot/transitions')>()),
  transitionBookingStatus: vi.fn(async () => ({ ok: false, reason: 'wrong_status', currentStatus: status })),
}));

beforeAll(() => {
  process.env.TELEGRAM_ADMIN_GROUP_ID = '-1001234567890';
  process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'dummy';
});
beforeEach(() => {
  sent.length = 0;
  status = 'cancelled';
});

function fakeCtx(data: string) {
  return {
    callbackQuery: { data, message: { message_thread_id: 506, text: '🐕 НОВАЯ ЗАЯВКА #22BE80E0' } },
    answerCallbackQuery: vi.fn(async () => true),
    reply: vi.fn(),
    editMessageText: vi.fn(async () => true),
    editMessageReplyMarkup: vi.fn(async () => true),
    api: { sendMessage: vi.fn() },
    chat: { id: -1001234567890 },
    from: { id: 1 },
  };
}

const ID = '22be80e0-9e4e-41e6-a6d3-87fc99f3112b';

describe('buttons on a request the client already cancelled', () => {
  for (const data of [`confirm_${ID}`, `reject_${ID}`, `rjr_${ID}_ns`]) {
    it(`${data.split('_')[0]}: popup + buttons removed + message marked, no "⏳" first`, async () => {
      const { handleBookingCallback } = await import('@/lib/bot/callbacks-booking');
      const ctx = fakeCtx(data);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect(await handleBookingCallback(ctx as any, data)).toBe(true);
      expect(ctx.answerCallbackQuery).toHaveBeenCalledTimes(1);
      const [arg] = ctx.answerCallbackQuery.mock.calls[0] as unknown as [{ text: string; show_alert: boolean }];
      expect(arg.show_alert).toBe(true);
      expect(arg.text).toContain('неактуальна');
      expect(arg.text).toContain('отменена');
      const [text, opts] = ctx.editMessageText.mock.calls[0] as unknown as [string, { reply_markup: unknown }];
      expect(text).toContain('НЕАКТУАЛЬНО');
      expect(opts.reply_markup).toEqual({ inline_keyboard: [] });
    }, 30_000);
  }
});

describe('site-side decisions retire the request buttons', () => {
  it('removes the buttons and replies under the request card', async () => {
    const { retireBookingButtons } = await import('@/lib/telegram-notify');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await retireBookingButtons(fakeDb as any, ID, '🚫 Клиент отменил эту заявку на сайте.');
    expect(sent.map((s) => s.method)).toEqual(['editMessageReplyMarkup', 'sendMessage']);
    expect(sent[0].body).toMatchObject({ chat_id: -1001234567890, message_id: 653, reply_markup: { inline_keyboard: [] } });
    expect(sent[1].body).toMatchObject({ reply_parameters: { message_id: 653, allow_sending_without_reply: true } });
  });
});

describe('visit times in client messages', () => {
  it('visitsLine lists the visits and hours per day', async () => {
    const { visitsLine } = await import('@/lib/telegram-notify');
    expect(visitsLine([{ start: '09:00', end: '11:00' }, { start: '17:00', end: '19:30' }], 4.5)).toBe(
      '🏠 Визиты: 09:00-11:00, 17:00-19:30 (4,5 ч в день)\n'
    );
    expect(visitsLine([], 2)).toBe('');
    expect(visitsLine(null, null)).toBe('');
  });

  it('"Заявка принята" shows all services and the visit times', async () => {
    const { notifyClientBookingCreated } = await import('@/lib/telegram-notify');
    const db = {
      from: () => {
        const q = {
          select: () => q,
          eq: () => q,
          limit: () => q,
          single: async () => ({ data: { telegram_user_id: 777, phone: null } }),
          maybeSingle: async () => ({ data: null }),
        };
        return q;
      },
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await notifyClientBookingCreated(db as any, {
      bookingId: ID,
      profileId: 'p1',
      phone: '',
      petName: 'Бим',
      serviceType: 'daycare',
      serviceTypes: ['daycare', 'grooming'],
      visitSlots: [{ start: '10:00', end: '12:00' }],
      hoursPerDay: 2,
      startDate: '2031-05-01',
      endDate: '2031-05-02',
      totalPrice: 140,
    });
    const text = String(sent.at(-1)?.body.text);
    expect(text).toContain('Присмотр у вас дома, Груминг');
    expect(text).toContain('🏠 Визиты: 10:00-12:00 (2 ч в день)');
  });
});
