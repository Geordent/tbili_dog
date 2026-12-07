import { describe, it, expect } from 'vitest';
import { createTestDb, asRole, seedClient, book } from './harness';

describe('020: price periods', () => {
  it('admin (service_role) manages periods; anon reads only active ones and cannot write', async () => {
    const db = await createTestDb();
    await asRole(db, 'service_role', async () => {
      await db.query(
        `INSERT INTO price_periods (label, start_date, end_date, adjust_percent) VALUES
         ('Новый год', '2031-12-28', '2032-01-08', 30),
         ('Старое', '2031-06-01', '2031-06-02', -10)`
      );
      await db.query(`UPDATE price_periods SET active = false WHERE label = 'Старое'`);
    });
    const visible = await asRole(db, 'anon', () =>
      db.query<{ label: string }>(`SELECT label FROM price_periods`)
    );
    expect(visible.rows.map((r) => r.label)).toEqual(['Новый год']);
    await expect(
      asRole(db, 'anon', () =>
        db.query(`INSERT INTO price_periods (label, start_date, end_date, adjust_percent) VALUES ('x','2031-01-01','2031-01-02',5)`)
      )
    ).rejects.toThrow(/permission denied/);
    await expect(
      asRole(db, 'authenticated', () => db.query(`DELETE FROM price_periods`))
    ).rejects.toThrow(/permission denied/);
  }, 60_000);

  it('DB rejects nonsense even if the API is bypassed', async () => {
    const db = await createTestDb();
    const bad = [
      `('a','2031-02-01','2031-01-01',10)`, // reversed
      `('a','2031-01-01','2033-01-01',10)`, // > 366 days
      `('a','2031-01-01','2031-01-02',0)`, // zero
      `('a','2031-01-01','2031-01-02',-95)`, // below -90
      `(' ','2031-01-01','2031-01-02',10)`, // empty label
    ];
    for (const v of bad) {
      await expect(
        db.query(`INSERT INTO price_periods (label, start_date, end_date, adjust_percent) VALUES ${v}`)
      ).rejects.toThrow(/check constraint/);
    }
  }, 60_000);

  it('adding or deleting a period over existing bookings never touches them', async () => {
    const db = await createTestDb();
    const c = await seedClient(db, '+995500000001');
    const id = await book(db, c, '2031-12-30', '2032-01-02', 'confirmed');
    await db.query(`UPDATE bookings SET total_price = 200 WHERE id = $1`, [id]);
    await db.query(
      `INSERT INTO price_periods (label, start_date, end_date, adjust_percent) VALUES ('НГ','2031-12-28','2032-01-08',50)`
    );
    await db.query(`DELETE FROM price_periods`);
    const r = await db.query<{ total_price: string; status: string }>(
      `SELECT total_price, status FROM bookings WHERE id = $1`, [id]
    );
    expect(r.rows[0]).toEqual({ total_price: '200.00', status: 'confirmed' });
  }, 60_000);

  it('settings RPC saves price_from and keeps it when an old client omits it', async () => {
    const db = await createTestDb();
    const settings = `{"week_discount":10,"second_pet_discount":15,"max_capacity":3,"max_per_owner":2,"contact_phone":"","contact_instagram":"","contact_telegram":"","pricing_mode":"fixed","announcement":""}`;
    await asRole(db, 'service_role', async () => {
      await db.query(`SELECT update_business_settings($1::jsonb, $2::jsonb)`, [
        JSON.stringify([{ id: 'hotel', price_per_day: 55, min_days: 1, active: true, price_on_request: false, price_from: true }]),
        settings,
      ]);
      await db.query(`SELECT update_business_settings($1::jsonb, $2::jsonb)`, [
        JSON.stringify([{ id: 'hotel', price_per_day: 60, min_days: 1, active: true, price_on_request: false }]),
        settings,
      ]);
    });
    const r = await db.query<{ price_per_day: string; price_from: boolean }>(
      `SELECT price_per_day, price_from FROM services WHERE id = 'hotel'`
    );
    expect(r.rows[0]).toEqual({ price_per_day: '60.00', price_from: true });
    await expect(
      asRole(db, 'anon', () => db.query(`SELECT update_business_settings('[]'::jsonb, '{}'::jsonb)`))
    ).rejects.toThrow(/permission denied/);
  }, 60_000);
});
