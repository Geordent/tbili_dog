// Migration 027 (owner's rule 2026-12-10): any number of home-visit requests
// may wait for a day; once a day has a CONFIRMED home visit, new home-visit
// requests for it are refused and no other one can be confirmed for it.
// Boarding is not involved.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { createTestDb, asRole, seedClient } from './harness';

const D = '2031-05-10';
type Slot = { start: string; end: string };
let n = 0;

async function visit(db: PGlite, slots: Slot[], status = 'pending', start = D, end = D): Promise<string> {
  const c = await seedClient(db, `+9955000027${String(n++).padStart(2, '0')}`);
  const r = await db.query<{ id: string }>(
    `INSERT INTO bookings (user_id, pet_id, start_date, end_date, service_type, service_types, payment_method, total_price, status, visit_slots)
     VALUES ($1, $2, $3, $4, 'daycare', '["daycare"]'::jsonb, 'cash', 0, $5, $6::jsonb) RETURNING id`,
    [c.profileId, c.petId, start, end, status, JSON.stringify(slots)]
  );
  return r.rows[0].id;
}
const confirm = (db: PGlite, id: string) => db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [id]);

describe('027: one confirmed home visit per day', () => {
  it('any number of requests may wait for the same day and time', async () => {
    const db = await createTestDb();
    for (let i = 0; i < 4; i++) await visit(db, [{ start: '10:00', end: '12:00' }]);
    const r = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM bookings WHERE status = 'pending'`);
    expect(r.rows[0].n).toBe(4);
  }, 60_000);

  it('the admin confirms one; the others cannot be confirmed, rejecting them works', async () => {
    const db = await createTestDb();
    const a = await visit(db, [{ start: '10:00', end: '12:00' }]);
    const b = await visit(db, [{ start: '15:00', end: '17:00' }]); // other time, same day
    await confirm(db, a);
    await expect(confirm(db, b)).rejects.toThrow(/2031-05-10 ситтер уже занят/);
    await db.query(`UPDATE bookings SET status = 'rejected', status_reason = 'На выбранные даты нет свободных мест' WHERE id = $1`, [b]);
  }, 60_000);

  it('after a confirmed home visit a new request for that day is refused at once, at any time', async () => {
    const db = await createTestDb();
    await visit(db, [{ start: '09:00', end: '10:00' }], 'confirmed');
    await expect(visit(db, [{ start: '18:00', end: '20:00' }])).rejects.toThrow(/2031-05-10 ситтер уже занят у другого клиента/);
  }, 60_000);

  it('a period is refused if any of its days is taken; other days, cancelled and pending ones do not count', async () => {
    const db = await createTestDb();
    await visit(db, [{ start: '10:00', end: '12:00' }], 'confirmed', '2031-05-12', '2031-05-12');
    const cancelled = await visit(db, [{ start: '10:00', end: '12:00' }], 'confirmed', D, D);
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [cancelled]);
    await visit(db, [{ start: '10:00', end: '12:00' }], 'pending', D, D);
    await visit(db, [{ start: '10:00', end: '12:00' }], 'pending', D, '2031-05-11');
    await expect(visit(db, [{ start: '10:00', end: '12:00' }], 'pending', D, '2031-05-13')).rejects.toThrow(/2031-05-12/);
  }, 60_000);

  it('a confirmed visit can be edited; moving it onto a taken day is refused', async () => {
    const db = await createTestDb();
    await visit(db, [{ start: '15:00', end: '17:00' }], 'confirmed', '2031-05-12', '2031-05-12');
    const mine = await visit(db, [{ start: '10:00', end: '12:00' }], 'confirmed');
    await db.query(`UPDATE bookings SET notes = 'код домофона 12' WHERE id = $1`, [mine]);
    await db.query(`UPDATE bookings SET visit_slots = '[{"start":"09:00","end":"12:00"}]'::jsonb WHERE id = $1`, [mine]);
    await expect(
      db.query(`UPDATE bookings SET start_date = '2031-05-12', end_date = '2031-05-12' WHERE id = $1`, [mine])
    ).rejects.toThrow(/2031-05-12 ситтер уже занят/);
  }, 60_000);

  it('boarding and grooming neither block nor are blocked by home visits', async () => {
    const db = await createTestDb();
    for (const phone of ['+995500002801', '+995500002802', '+995500002803']) {
      const c = await seedClient(db, phone);
      await db.query(
        `INSERT INTO bookings (user_id, pet_id, start_date, end_date, service_type, service_types, payment_method, total_price, status)
         VALUES ($1, $2, $3, $3, 'hotel', '["hotel"]'::jsonb, 'cash', 0, 'confirmed')`,
        [c.profileId, c.petId, D]
      );
    }
    await visit(db, [{ start: '10:00', end: '12:00' }], 'confirmed'); // boarding is full, the visit still goes
    const g = await seedClient(db, '+995500002810');
    await db.query(
      `INSERT INTO bookings (user_id, pet_id, start_date, end_date, service_type, service_types, payment_method, total_price, status)
       VALUES ($1, $2, $3, $3, 'grooming', '["grooming"]'::jsonb, 'cash', 0, 'confirmed')`,
      [g.profileId, g.petId, D]
    );
  }, 60_000);

  it('the API can ask the DB first (service_role only); verify is all true; rollback restores 026', async () => {
    const db = await createTestDb();
    await visit(db, [{ start: '10:00', end: '12:00' }], 'confirmed');
    const ask = () =>
      db.query<{ r: string | null }>(`SELECT home_visit_conflict($1, $1, $2::jsonb, NULL) AS r`, [D, '[{"start":"17:00","end":"19:00"}]']);
    const r = await asRole(db, 'service_role', ask);
    expect(r.rows[0].r).toMatch(/ситтер уже занят/);
    await expect(asRole(db, 'anon', ask)).rejects.toThrow(/permission denied/);

    const v = await db.query<Record<string, boolean>>(readFileSync(join(__dirname, '../../supabase/checks/027_verify.sql'), 'utf8'));
    for (const [k, val] of Object.entries(v.rows[0])) expect(val, k).toBe(true);

    await db.exec(readFileSync(join(__dirname, '../../supabase/rollback/027_rollback.sql'), 'utf8'));
    await visit(db, [{ start: '10:00', end: '12:00' }]); // allowed again (026 behaviour)
  }, 60_000);
});
