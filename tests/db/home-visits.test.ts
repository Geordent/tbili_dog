// Migration 026: home visits ('daycare') and grooming do not take a boarding place.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { createTestDb, asRole, seedClient } from './harness';

const D = '2031-05-10';

async function bookAs(
  db: PGlite,
  c: { profileId: string; petId: string },
  service: 'hotel' | 'daycare' | 'grooming',
  start: string,
  end: string,
  status = 'pending'
): Promise<string> {
  const r = await db.query<{ id: string }>(
    `INSERT INTO bookings (user_id, pet_id, start_date, end_date, service_type, service_types, payment_method, total_price, status)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'cash', 0, $7) RETURNING id`,
    [c.profileId, c.petId, start, end, service, JSON.stringify([service]), status]
  );
  return r.rows[0].id;
}

async function fillDay(db: PGlite) {
  for (const phone of ['+995500000301', '+995500000302', '+995500000303']) {
    await bookAs(db, await seedClient(db, phone), 'hotel', D, D, 'confirmed');
  }
}

async function unavailable(db: PGlite) {
  const r = await asRole(db, 'service_role', () =>
    db.query<{ unavailable_date: string }>(`SELECT unavailable_date FROM get_unavailable_dates($1, $1)`, [D])
  );
  return r.rows.length;
}

describe('026: home visits and grooming take no place', () => {
  it('confirmed home visits and grooming never fill a day', async () => {
    const db = await createTestDb();
    for (let i = 0; i < 5; i++) {
      const c = await seedClient(db, `+99550000040${i}`);
      await bookAs(db, c, i % 2 ? 'grooming' : 'daycare', D, D, 'confirmed');
    }
    expect(await unavailable(db)).toBe(0);
  }, 60_000);

  it('a home visit can be requested and confirmed on a day full of boarding', async () => {
    const db = await createTestDb();
    await fillDay(db);
    expect(await unavailable(db)).toBe(1);
    const c = await seedClient(db, '+995500000310');
    const id = await bookAs(db, c, 'daycare', D, D);
    await db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [id]);
    // boarding is still refused on that day
    const c2 = await seedClient(db, '+995500000311');
    await expect(bookAs(db, c2, 'hotel', D, D)).rejects.toThrow(/все места заняты/);
  }, 60_000);

  it('days closed by an admin refuse home visits too', async () => {
    const db = await createTestDb();
    await db.query(`INSERT INTO blocked_dates (start_date, end_date) VALUES ($1, $1)`, [D]);
    const c = await seedClient(db, '+995500000320');
    await expect(bookAs(db, c, 'daycare', '2031-05-09', '2031-05-11')).rejects.toThrow(/2031-05-10 приём закрыт/);
    await bookAs(db, c, 'daycare', '2031-05-11', '2031-05-12');
  }, 60_000);

  it('turning a home visit into boarding on a full day is refused', async () => {
    const db = await createTestDb();
    await fillDay(db);
    const c = await seedClient(db, '+995500000330');
    const id = await bookAs(db, c, 'daycare', D, D, 'confirmed');
    await expect(
      db.query(`UPDATE bookings SET service_type = 'hotel', service_types = '["hotel"]' WHERE id = $1`, [id])
    ).rejects.toThrow(/все места заняты/);
    // notes on a home visit on a full day are fine
    await db.query(`UPDATE bookings SET notes = 'ключ у соседки' WHERE id = $1`, [id]);
  }, 60_000);

  it('per-owner limit counts boarding only', async () => {
    const db = await createTestDb();
    const c = await seedClient(db, '+995500000340', 'A');
    const pets = [c.petId];
    for (const name of ['B', 'C']) {
      const p = await db.query<{ id: string }>(`INSERT INTO pets (owner_id, name) VALUES ($1, $2) RETURNING id`, [c.profileId, name]);
      pets.push(p.rows[0].id);
    }
    await bookAs(db, { profileId: c.profileId, petId: pets[0] }, 'hotel', D, D, 'confirmed');
    await bookAs(db, { profileId: c.profileId, petId: pets[1] }, 'hotel', D, D, 'confirmed');
    // a third dog at home is not limited by the boarding per-owner limit
    await bookAs(db, { profileId: c.profileId, petId: pets[2] }, 'daycare', D, D, 'confirmed');
  }, 60_000);

  it('stores the visit schedule; hours are bounded', async () => {
    const db = await createTestDb();
    const c = await seedClient(db, '+995500000350');
    const id = await bookAs(db, c, 'daycare', D, D);
    await db.query(
      `UPDATE bookings SET visit_slots = $2::jsonb, hours_per_day = 5 WHERE id = $1`,
      [id, JSON.stringify([{ start: '08:00', end: '10:00' }, { start: '18:00', end: '21:00' }])]
    );
    await expect(db.query(`UPDATE bookings SET hours_per_day = 30 WHERE id = $1`, [id])).rejects.toThrow(/check constraint/);
  }, 60_000);

  it('verify script is all true; rollback makes every booking take a place again', async () => {
    const db = await createTestDb();
    const v = await db.query<Record<string, boolean>>(
      readFileSync(join(__dirname, '../../supabase/checks/026_verify.sql'), 'utf8')
    );
    for (const [k, val] of Object.entries(v.rows[0])) expect(val, k).toBe(true);
    for (let i = 0; i < 3; i++) {
      await bookAs(db, await seedClient(db, `+99550000036${i}`), 'daycare', D, D, 'confirmed');
    }
    expect(await unavailable(db)).toBe(0);
    await db.exec(readFileSync(join(__dirname, '../../supabase/rollback/026_rollback.sql'), 'utf8'));
    expect(await unavailable(db)).toBe(1);
  }, 60_000);
});

describe('026: minimum visit length setting', () => {
  it('defaults to 60, saved by the settings RPC, bounded to 30-minute steps', async () => {
    const db = await createTestDb();
    const r0 = await db.query<{ m: number }>(`SELECT min_visit_minutes AS m FROM services WHERE id = 'daycare'`);
    expect(r0.rows[0].m).toBe(60);
    const settings = await db.query<{ s: unknown }>(`SELECT to_jsonb(a) - 'id' - 'updated_at' AS s FROM app_settings a WHERE id = 1`);
    await asRole(db, 'service_role', () =>
      db.query(`SELECT update_business_settings($1::jsonb, $2::jsonb)`, [
        JSON.stringify([{ id: 'daycare', price_per_day: 15, min_days: 2, active: true, price_on_request: false, price_from: true, min_visit_minutes: 90 }]),
        JSON.stringify(settings.rows[0].s),
      ])
    );
    const r1 = await db.query<{ m: number; p: string }>(`SELECT min_visit_minutes AS m, price_per_day AS p FROM services WHERE id = 'daycare'`);
    expect(r1.rows[0].m).toBe(90);
    // an older client without the field keeps the value
    await asRole(db, 'service_role', () =>
      db.query(`SELECT update_business_settings($1::jsonb, $2::jsonb)`, [
        JSON.stringify([{ id: 'daycare', price_per_day: 15, min_days: 2, active: true, price_on_request: false }]),
        JSON.stringify(settings.rows[0].s),
      ])
    );
    const r2 = await db.query<{ m: number }>(`SELECT min_visit_minutes AS m FROM services WHERE id = 'daycare'`);
    expect(r2.rows[0].m).toBe(90);
    await expect(db.query(`UPDATE services SET min_visit_minutes = 45 WHERE id = 'daycare'`)).rejects.toThrow(/check constraint/);
  }, 60_000);
});
