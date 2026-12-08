import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('@/lib/supabase/server', () => ({ createSupabaseServer: vi.fn() }));

import { guestDecision, resolveClientProfile, PHONE_REGISTERED_MESSAGE } from '@/lib/client-profile';

type Row = { id: string; auth_user_id: string | null; phone: string | null; full_name: string };

/** Minimal in-memory stand-in for the profiles table (only what the module uses). */
function fakeDb(rows: Row[]) {
  let seq = 0;
  const db = {
    rows,
    from() {
      return {
        select() {
          const filters: [keyof Row, unknown][] = [];
          const q = {
            eq(col: keyof Row, val: unknown) {
              filters.push([col, val]);
              return q;
            },
            async maybeSingle() {
              const r = rows.find((x) => filters.every(([c, v]) => x[c] === v));
              return { data: r ?? null, error: null };
            },
          };
          return q;
        },
        update(patch: Partial<Row>) {
          return {
            async eq(col: keyof Row, val: unknown) {
              const r = rows.find((x) => x[col] === val)!;
              if (patch.phone && rows.some((x) => x !== r && x.phone === patch.phone)) {
                return { error: { code: '23505', message: 'dup' } };
              }
              Object.assign(r, patch);
              return { error: null };
            },
          };
        },
        insert(row: Partial<Row>) {
          return {
            select() {
              return {
                async single() {
                  const dupPhone = row.phone && rows.some((x) => x.phone === row.phone);
                  const dupAuth = row.auth_user_id && rows.some((x) => x.auth_user_id === row.auth_user_id);
                  if (dupPhone || dupAuth) return { data: null, error: { code: '23505', message: 'dup' } };
                  const r: Row = {
                    id: `new${++seq}`,
                    auth_user_id: row.auth_user_id ?? null,
                    phone: row.phone ?? null,
                    full_name: row.full_name ?? '',
                  };
                  rows.push(r);
                  return { data: { id: r.id }, error: null };
                },
              };
            },
          };
        },
      };
    },
  };
  return db as unknown as SupabaseClient & { rows: Row[] };
}

const registered: Row = { id: 'reg', auth_user_id: 'u-reg', phone: '+995555000001', full_name: 'Reg' };
const guest: Row = { id: 'gst', auth_user_id: null, phone: '+995555000002', full_name: 'Guest' };

describe('guestDecision', () => {
  it('create / reuse guest / refuse registered', () => {
    expect(guestDecision(null)).toBe('create');
    expect(guestDecision({ id: 'g', auth_user_id: null })).toBe('reuse');
    expect(guestDecision({ id: 'r', auth_user_id: 'u' })).toBe('refuse');
  });
});

describe('resolveClientProfile', () => {
  it('signed in: always the own profile, even with someone else\'s phone in the form', async () => {
    const db = fakeDb([{ ...registered }, { ...guest }, { id: 'me', auth_user_id: 'u-me', phone: '+995555000009', full_name: 'Me' }]);
    const r = await resolveClientProfile(db, 'u-me', { fullName: 'Me', phone: registered.phone! });
    expect(r).toEqual({ ok: true, profileId: 'me', signedIn: true });
    // the other client's profile is untouched
    expect(db.rows.find((x) => x.id === 'reg')!.full_name).toBe('Reg');
  });

  it('signed in with empty phone: fills it when free, ignores it when taken', async () => {
    const db = fakeDb([{ ...guest }, { id: 'me', auth_user_id: 'u-me', phone: null, full_name: 'Me' }]);
    expect((await resolveClientProfile(db, 'u-me', { fullName: 'Me', phone: guest.phone! })).ok).toBe(true);
    expect(db.rows.find((x) => x.id === 'me')!.phone).toBeNull();
    await resolveClientProfile(db, 'u-me', { fullName: 'Me', phone: '+995555000077' });
    expect(db.rows.find((x) => x.id === 'me')!.phone).toBe('+995555000077');
  });

  it('signed in without a profile: creates one, without the phone if it is taken', async () => {
    const db = fakeDb([{ ...guest }]);
    const r = await resolveClientProfile(db, 'u-new', { fullName: 'New', phone: guest.phone! });
    expect(r.ok && r.signedIn).toBe(true);
    const created = db.rows.find((x) => x.auth_user_id === 'u-new')!;
    expect(created.phone).toBeNull();
  });

  it('guest: reuses a guest profile and renames it', async () => {
    const db = fakeDb([{ ...guest }]);
    const r = await resolveClientProfile(db, null, { fullName: 'Guest Renamed', phone: guest.phone! });
    expect(r).toEqual({ ok: true, profileId: 'gst', signedIn: false });
    expect(db.rows[0].full_name).toBe('Guest Renamed');
  });

  it('guest: refuses a phone that belongs to a registered account', async () => {
    const db = fakeDb([{ ...registered }]);
    const r = await resolveClientProfile(db, null, { fullName: 'Intruder', phone: registered.phone! });
    expect(r).toEqual({ ok: false, status: 409, error: PHONE_REGISTERED_MESSAGE });
    expect(db.rows[0].full_name).toBe('Reg');
  });

  it('guest: new phone creates a guest profile', async () => {
    const db = fakeDb([]);
    const r = await resolveClientProfile(db, null, { fullName: 'Fresh', phone: '+995555000055' });
    expect(r.ok && !r.signedIn).toBe(true);
    expect(db.rows[0].auth_user_id).toBeNull();
  });
});
