// Database behaviour tests: run every migration on a real Postgres (PGlite)
// and assert capacity rules, privileges and the 019 hardening.
import { describe, it, expect, beforeEach } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createTestDb, asRole, seedClient, book } from './harness';

const D1 = '2031-05-10';
const D2 = '2031-05-12';

async function fillDay(db: PGlite) {
  const ids: string[] = [];
  for (const phone of ['+995500000001', '+995500000002', '+995500000003']) {
    ids.push(await book(db, await seedClient(db, phone), D1, D2, 'confirmed'));
  }
  return ids; // capacity is 3 by default
}

describe('pre-019 baseline (documents the bug 019 fixes)', () => {
  it('after lowering capacity, cancelling a booking on a full day fails', async () => {
    const db = await createTestDb({ until: '019' });
    const [first] = await fillDay(db);
    await db.exec('UPDATE app_settings SET max_capacity = 2 WHERE id = 1');
    await expect(
      db.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [first])
    ).rejects.toThrow(/not available/);
  }, 60_000);
});

describe('019: booking validation', () => {
  let db: PGlite;
  beforeEach(async () => {
    db = await createTestDb();
  }, 60_000);

  it('still blocks overbooking', async () => {
    await fillDay(db);
    const extra = await seedClient(db, '+995500000009');
    await expect(book(db, extra, D1, D1)).rejects.toThrow(/все места заняты/);
  });

  it('cancel / reject / confirm / notes work after capacity was lowered', async () => {
    const [a, b, c] = await fillDay(db);
    await db.exec(`UPDATE bookings SET status = 'pending' WHERE id = '${c}'`);
    await db.exec('UPDATE app_settings SET max_capacity = 2 WHERE id = 1');
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [a]);
    await db.query(`UPDATE bookings SET notes = 'late pickup' WHERE id = $1`, [b]);
    await db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [c]);
    await db.query(`UPDATE bookings SET status = 'rejected' WHERE id = $1`, [c]);
    const r = await db.query<{ n: number }>(
      `SELECT count(*)::int n FROM bookings WHERE status IN ('pending','confirmed')`
    );
    expect(r.rows[0].n).toBe(1);
  });

  it('expiry cron is not blocked by an over-capacity day', async () => {
    // 019-era rule (48h expiry); 024 dropped it, see confirmed-capacity.test.ts.
    db = await createTestDb({ until: '024' });
    const [, , c] = await fillDay(db);
    await db.exec(
      `UPDATE bookings SET status = 'pending', created_at = now() - interval '3 days' WHERE id = '${c}'`
    );
    await db.exec('UPDATE app_settings SET max_capacity = 1 WHERE id = 1');
    const r = await db.query<{ n: number }>('SELECT expire_stale_pending_bookings() AS n');
    expect(r.rows[0].n).toBe(1);
  });

  it('re-activating a cancelled booking on a full day is blocked', async () => {
    await fillDay(db);
    const late = await seedClient(db, '+995500000010');
    // created on a free day, cancelled, then someone tries to revive it onto the full day
    const id = await book(db, late, '2031-06-01', '2031-06-02');
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [id]);
    await db.query(`UPDATE bookings SET start_date = $2, end_date = $2 WHERE id = $1`, [id, D1]);
    await expect(
      db.query(`UPDATE bookings SET status = 'pending' WHERE id = $1`, [id])
    ).rejects.toThrow(/все места заняты/);
  });

  it('moving an active booking onto a full day is blocked', async () => {
    await fillDay(db);
    const other = await seedClient(db, '+995500000011');
    const id = await book(db, other, '2031-06-01', '2031-06-02');
    await expect(
      db.query(`UPDATE bookings SET start_date = $2, end_date = $2 WHERE id = $1`, [id, D1])
    ).rejects.toThrow(/все места заняты/);
  });

  it('per-owner limit still applies', async () => {
    const c = await seedClient(db, '+995500000020', 'A');
    const pet2 = await db.query<{ id: string }>(
      `INSERT INTO pets (owner_id, name) VALUES ($1, 'B') RETURNING id`, [c.profileId]
    );
    const pet3 = await db.query<{ id: string }>(
      `INSERT INTO pets (owner_id, name) VALUES ($1, 'C') RETURNING id`, [c.profileId]
    );
    // Since 024 only confirmed bookings count toward the per-owner limit.
    await book(db, c, D1, D1, 'confirmed');
    await book(db, { profileId: c.profileId, petId: pet2.rows[0].id }, D1, D1, 'confirmed');
    await expect(
      book(db, { profileId: c.profileId, petId: pet3.rows[0].id }, D1, D1, 'confirmed')
    ).rejects.toThrow(/максимум/);
  });
});

describe('019: range guards', () => {
  it('rejects huge or inverted ranges inside the database', async () => {
    const db = await createTestDb();
    await expect(
      db.query(`SELECT * FROM get_unavailable_dates('2000-01-01', '2099-12-31')`)
    ).rejects.toThrow(/too large range/);
    await expect(
      db.query(`SELECT * FROM get_unavailable_dates('2031-02-01', '2031-01-01')`)
    ).rejects.toThrow(/invalid/);
    const r = await db.query<{ can_book: boolean }>(
      `SELECT can_book FROM check_booking_availability('2031-01-01', '2033-01-01', NULL)`
    );
    expect(r.rows[0].can_book).toBe(false);
    const ok = await db.query(`SELECT * FROM get_unavailable_dates('2031-01-01', '2031-12-31')`);
    expect(ok.rows).toEqual([]);
  }, 60_000);
});

describe('018 + 019: privileges', () => {
  let db: PGlite;
  beforeEach(async () => {
    db = await createTestDb();
  }, 60_000);

  const rpcs = [
    `SELECT * FROM get_unavailable_dates('2031-01-01', '2031-01-31')`,
    `SELECT * FROM check_booking_availability('2031-01-01', '2031-01-02', NULL)`,
    `SELECT expire_stale_pending_bookings()`,
    `SELECT update_business_settings('[]'::jsonb, '{}'::jsonb)`,
  ];

  it.each(['anon', 'authenticated'] as const)('%s cannot call business RPCs', async (role) => {
    for (const sql of rpcs) {
      await expect(asRole(db, role, () => db.query(sql))).rejects.toThrow(/permission denied/);
    }
  });

  it('service_role can call the read RPCs and the cron', async () => {
    await asRole(db, 'service_role', async () => {
      await db.query(rpcs[0]);
      await db.query(rpcs[1]);
      await db.query(rpcs[2]);
    });
  });

  it('a logged-in user cannot promote themselves or write bookings directly', async () => {
    const uid = '11111111-1111-1111-1111-111111111111';
    await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'u@example.com')`, [uid]);
    const p = await db.query<{ id: string }>(
      `INSERT INTO profiles (auth_user_id, full_name, phone) VALUES ($1, 'U', '+995511111111') RETURNING id`,
      [uid]
    );
    const pet = await db.query<{ id: string }>(
      `INSERT INTO pets (owner_id, name) VALUES ($1, 'Rex') RETURNING id`, [p.rows[0].id]
    );
    await asRole(db, 'authenticated', async () => {
      // can read own profile
      const own = await db.query(`SELECT id FROM profiles`);
      expect(own.rows.length).toBe(1);
      await expect(db.query(`UPDATE profiles SET role = 'admin'`)).rejects.toThrow(/permission denied/);
      await expect(
        db.query(
          `INSERT INTO bookings (user_id, pet_id, start_date, end_date, service_type, payment_method, total_price, status)
           VALUES ($1, $2, '2031-01-01', '2031-01-02', 'hotel', 'cash', 0, 'confirmed')`,
          [p.rows[0].id, pet.rows[0].id]
        )
      ).rejects.toThrow(/permission denied/);
    }, uid);
  });

  it('every SECURITY DEFINER function pins search_path', async () => {
    const r = await db.query<{ proname: string }>(`
      SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.prosecdef
        AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%')`);
    expect(r.rows).toEqual([]);
  });
});

describe('019: profiles.phone', () => {
  it('converts empty phones to NULL and allows several phone-less (OAuth) profiles', async () => {
    const db = await createTestDb({ until: '019' });
    await db.exec(`INSERT INTO profiles (full_name, phone) VALUES ('OAuth A', '')`);
    // pre-019: a second OAuth user with '' collides on UNIQUE(phone) — the prod error
    await expect(
      db.exec(`INSERT INTO profiles (full_name, phone) VALUES ('OAuth B', '')`)
    ).rejects.toThrow(/duplicate key/);

    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    await db.exec(
      readFileSync(join(__dirname, '..', '..', 'supabase', 'migrations', '019_db_hardening.sql'), 'utf8')
    );
    const r = await db.query<{ n: number }>(`SELECT count(*)::int n FROM profiles WHERE phone IS NULL`);
    expect(r.rows[0].n).toBe(1);
    await db.exec(`INSERT INTO profiles (full_name, phone) VALUES ('OAuth B', NULL), ('OAuth C', NULL)`);
    await expect(
      db.exec(`INSERT INTO profiles (full_name, phone) VALUES ('Dup', '+995500000001'), ('Dup2', '+995500000001')`)
    ).rejects.toThrow(/duplicate key/);
  }, 60_000);
});
