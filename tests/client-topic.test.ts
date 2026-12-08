import { describe, it, expect, beforeAll } from 'vitest';

beforeAll(() => {
  process.env.TELEGRAM_ADMIN_GROUP_ID = '-1001234567890';
  process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'dummy';
});

type Row = { thread_id: number; profile_id: string | null; phone: string | null };

/** Minimal telegram_threads stand-in for clientTopicUrl. */
function fakeDb(rows: Row[]) {
  return {
    from() {
      const filters: [keyof Row, unknown][] = [];
      const q = {
        select: () => q,
        eq: (c: keyof Row, v: unknown) => {
          filters.push([c, v]);
          return q;
        },
        limit: () => q,
        maybeSingle: async () => ({ data: rows.find((r) => filters.every(([c, v]) => r[c] === v)) ?? null }),
      };
      return q;
    },
  };
}

describe('clientTopicUrl', () => {
  it('finds the topic by profile, then by phone, else null', async () => {
    const { clientTopicUrl } = await import('@/lib/bot/transitions');
    const db = fakeDb([
      { thread_id: 11, profile_id: 'p1', phone: null },
      { thread_id: 22, profile_id: null, phone: '995555123456' },
    ]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const call = (pid: string | null, phone: string | null) => clientTopicUrl(db as any, pid, phone);
    expect(await call('p1', null)).toBe('https://t.me/c/1234567890/11');
    expect(await call('p9', '+995 555 123 456')).toBe('https://t.me/c/1234567890/22');
    expect(await call('p9', '+995555000000')).toBeNull();
    expect(await call(null, null)).toBeNull();
  }, 30_000);
});
