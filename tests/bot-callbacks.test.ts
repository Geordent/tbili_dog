// Smoke test for the split callback router (src/lib/bot/callbacks-*.ts):
// the modules load, and a button they do not own is not swallowed by any of
// them (the router then answers "unknown command"), in the original order.
import { describe, it, expect, vi, beforeAll } from 'vitest';

beforeAll(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'dummy';
});

function fakeCtx(data: string) {
  return {
    callbackQuery: { data, message: { message_thread_id: 1, text: '' } },
    answerCallbackQuery: vi.fn(),
    reply: vi.fn(),
    editMessageText: vi.fn(),
    api: { sendMessage: vi.fn(), sendDocument: vi.fn() },
    chat: { id: 1 },
    from: { id: 1 },
  };
}

describe('bot callback modules', () => {
  it('do not handle foreign or unknown buttons', async () => {
    const { handleAdminMenuCallback } = await import('@/lib/bot/callbacks-admin-menu');
    const { handleBookingCallback } = await import('@/lib/bot/callbacks-booking');
    const { handleLeadCallback } = await import('@/lib/bot/callbacks-lead');
    for (const data of ['totally_unknown', 'xyz']) {
      const ctx = fakeCtx(data);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect(await handleAdminMenuCallback(ctx as any, data)).toBe(false);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect(await handleBookingCallback(ctx as any, data)).toBe(false);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect(await handleLeadCallback(ctx as any, data)).toBe(false);
      expect(ctx.answerCallbackQuery).not.toHaveBeenCalled();
    }
  }, 30_000); // first import of the bot modules (exceljs) is slow under a parallel run

  it('admin "back to menu" is handled by the admin module only', async () => {
    const { handleAdminMenuCallback } = await import('@/lib/bot/callbacks-admin-menu');
    const { handleBookingCallback } = await import('@/lib/bot/callbacks-booking');
    const ctx = fakeCtx('adm_menu_back');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await handleBookingCallback(ctx as any, 'adm_menu_back')).toBe(false);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await handleAdminMenuCallback(ctx as any, 'adm_menu_back')).toBe(true);
    expect(ctx.answerCallbackQuery).toHaveBeenCalled();
  }, 30_000);
});
