import { describe, it, expect } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { precheckAvailability } from '@/lib/full-days';

// Fake DB: the day is full of confirmed boarding; `closed` = admin-closed ranges.
function fakeDb(closed: { start_date: string; end_date: string }[] = [], visitClash: string | null = null) {
  const calls: string[] = [];
  const chain = {
    select: () => chain,
    lte: () => chain,
    gte: () => Promise.resolve({ data: closed, error: null }),
  };
  const db = {
    rpc: (name: string) => {
      calls.push(name);
      if (name === 'home_visit_conflict') return Promise.resolve({ data: visitClash, error: null });
      return Promise.resolve({
        data: [{ can_book: false, reason: 'На дату 2031-05-10 все места заняты', available_spots: 0, user_bookings_count: 0 }],
        error: null,
      });
    },
    from: (table: string) => {
      calls.push(table);
      return chain;
    },
  };
  return { db: db as unknown as SupabaseClient, calls };
}

describe('precheckAvailability (early check in /api/bookings)', () => {
  it('home visits are NOT refused on a day full of confirmed boarding (bug 2026-12-10)', async () => {
    const { db, calls } = fakeDb();
    expect(await precheckAvailability(db, ['daycare'], '2031-05-10', '2031-05-10')).toEqual({ ok: true });
    expect(calls).not.toContain('check_booking_availability');
  });

  it('grooming is not refused either', async () => {
    const { db } = fakeDb();
    expect(await precheckAvailability(db, ['grooming'], '2031-05-10', '2031-05-10')).toEqual({ ok: true });
  });

  it('boarding on a full day is refused with the DB reason', async () => {
    const { db } = fakeDb();
    expect(await precheckAvailability(db, ['hotel'], '2031-05-10', '2031-05-10')).toEqual({
      ok: false,
      error: 'На дату 2031-05-10 все места заняты',
    });
    expect(await precheckAvailability(db, ['grooming', 'hotel'], '2031-05-10', '2031-05-10')).toMatchObject({ ok: false });
  });

  it('home visits are refused on days closed by an admin', async () => {
    const { db } = fakeDb([{ start_date: '2031-05-09', end_date: '2031-05-11' }]);
    expect(await precheckAvailability(db, ['daycare'], '2031-05-10', '2031-05-12')).toEqual({
      ok: false,
      error: 'На дату 2031-05-10 приём закрыт',
    });
  });

  it('a home visit on a day with a confirmed home visit gets the DB reason (migration 027)', async () => {
    const reason = 'На дату 2031-05-10 ситтер уже занят у другого клиента. Выберите другой день';
    const { db, calls } = fakeDb([], reason);
    const slots = [{ start: '11:00', end: '13:00' }];
    expect(await precheckAvailability(db, ['daycare'], '2031-05-10', '2031-05-10', slots)).toEqual({ ok: false, error: reason });
    expect(calls).toContain('home_visit_conflict');
    expect(calls).not.toContain('check_booking_availability');
    const free = fakeDb([], null);
    expect(await precheckAvailability(free.db, ['daycare'], '2031-05-10', '2031-05-10', slots)).toEqual({ ok: true });
  });
});
