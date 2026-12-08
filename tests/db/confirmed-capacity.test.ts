// Migration 024: only confirmed bookings take a place; requests (pending) do not.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { createTestDb, asRole, seedClient, book } from './harness';

const D1 = '2031-05-10';
const D2 = '2031-05-12';

async function unavailable(db: PGlite, from: string, to: string) {
  const r = await asRole(db, 'service_role', () =>
    db.query<{ unavailable_date: string }>(
      `SELECT unavailable_date FROM get_unavailable_dates($1, $2) ORDER BY 1`, [from, to]
    )
  );
  return r.rows.map((x) => new Date(x.unavailable_date).toISOString().slice(0, 10));
}

async function seedMany(db: PGlite, n: number, offset = 0) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(await seedClient(db, `+9955000001${String(i + offset).padStart(2, '0')}`));
  return out;
}

describe('024: only confirmed bookings take a place', () => {
  it('requests never make a day unavailable, however many there are', async () => {
    const db = await createTestDb();
    for (const c of await seedMany(db, 5)) await book(db, c, D1, D2); // 5 pending > capacity 3
    expect(await unavailable(db, D1, D2)).toEqual([]);
    const chk = await db.query<{ can_book: boolean; available_spots: number }>(
      `SELECT can_book, available_spots FROM check_booking_availability($1, $2, NULL)`, [D1, D2]
    );
    expect(chk.rows[0]).toMatchObject({ can_book: true, available_spots: 3 });
  }, 60_000);

  it('confirmed bookings still fill the day', async () => {
    const db = await createTestDb();
    for (const c of await seedMany(db, 3)) await book(db, c, D1, D1, 'confirmed');
    expect(await unavailable(db, D1, D2)).toEqual([D1]);
  }, 60_000);

  it('confirming re-checks capacity: the 4th request cannot be confirmed on a full day', async () => {
    const db = await createTestDb();
    const clients = await seedMany(db, 4);
    const ids = [];
    for (const c of clients) ids.push(await book(db, c, D1, D2));
    for (const id of ids.slice(0, 3)) {
      await db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [id]);
    }
    await expect(
      db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [ids[3]])
    ).rejects.toThrow(/все места заняты/);
    // the request stays a request and can still be rejected / noted
    await db.query(`UPDATE bookings SET notes = 'другие даты?' WHERE id = $1`, [ids[3]]);
    await db.query(`UPDATE bookings SET status = 'rejected' WHERE id = $1`, [ids[3]]);
  }, 60_000);

  it('a new request on a day that is already full (confirmed) is refused', async () => {
    const db = await createTestDb();
    for (const c of await seedMany(db, 3)) await book(db, c, D1, D1, 'confirmed');
    const late = await seedClient(db, '+995500000199');
    await expect(book(db, late, D1, D1)).rejects.toThrow(/все места заняты/);
    await book(db, late, D2, D2); // the next day is free
  }, 60_000);

  it('confirmed bookings stay editable after capacity was lowered', async () => {
    const db = await createTestDb();
    const ids = [];
    for (const c of await seedMany(db, 3)) ids.push(await book(db, c, D1, D2, 'confirmed'));
    await db.exec('UPDATE app_settings SET max_capacity = 1 WHERE id = 1');
    await db.query(`UPDATE bookings SET notes = 'x', total_price = 100 WHERE id = $1`, [ids[0]]);
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [ids[1]]);
  }, 60_000);

  it('per-owner limit counts confirmed bookings only', async () => {
    const db = await createTestDb();
    const c = await seedClient(db, '+995500000150', 'A');
    const pets = [c.petId];
    for (const name of ['B', 'C']) {
      const p = await db.query<{ id: string }>(`INSERT INTO pets (owner_id, name) VALUES ($1, $2) RETURNING id`, [c.profileId, name]);
      pets.push(p.rows[0].id);
    }
    // three requests are fine (they hold nothing)
    const ids = [];
    for (const petId of pets) ids.push(await book(db, { profileId: c.profileId, petId }, D1, D1));
    await db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [ids[0]]);
    await db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [ids[1]]);
    await expect(
      db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [ids[2]])
    ).rejects.toThrow(/максимум/);
  }, 60_000);

  it('expiry: no 48h rule any more, only requests whose start day has passed', async () => {
    const db = await createTestDb();
    const [a, b] = await seedMany(db, 2);
    const fresh = await book(db, a, D1, D2);
    await db.query(`UPDATE bookings SET created_at = now() - interval '5 days' WHERE id = $1`, [fresh]);
    const past = await book(db, b, '2020-01-01', '2020-01-02');
    const r = await asRole(db, 'service_role', () =>
      db.query<{ n: number }>('SELECT expire_stale_pending_bookings() AS n')
    );
    expect(r.rows[0].n).toBe(1);
    const rows = await db.query<{ id: string; status: string }>(`SELECT id, status FROM bookings`);
    const byId = Object.fromEntries(rows.rows.map((x) => [x.id, x.status]));
    expect(byId[fresh]).toBe('pending');
    expect(byId[past]).toBe('cancelled');
  }, 60_000);

  it('rollback restores the old rule (requests hold a place, 48h expiry)', async () => {
    const db = await createTestDb();
    for (const c of await seedMany(db, 3)) await book(db, c, D1, D1);
    expect(await unavailable(db, D1, D1)).toEqual([]);
    await db.exec(readFileSync(join(__dirname, '../../supabase/rollback/024_rollback.sql'), 'utf8'));
    expect(await unavailable(db, D1, D1)).toEqual([D1]);
    const src = await db.query<{ prosrc: string }>(
      `SELECT prosrc FROM pg_proc WHERE proname = 'expire_stale_pending_bookings'`
    );
    expect(src.rows[0].prosrc).toMatch(/48 hours/);
  }, 60_000);
});
