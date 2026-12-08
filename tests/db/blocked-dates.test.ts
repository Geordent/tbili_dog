import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTestDb, asRole, seedClient, book } from './harness';

describe('023: blocked_dates (admin closes days)', () => {
  it('table is server-only and the DB rejects nonsense ranges', async () => {
    const db = await createTestDb();
    await asRole(db, 'service_role', () =>
      db.query(`INSERT INTO blocked_dates (start_date, end_date, reason) VALUES ('2031-05-01','2031-05-03','выходной')`)
    );
    for (const role of ['anon', 'authenticated'] as const) {
      await expect(asRole(db, role, () => db.query(`SELECT * FROM blocked_dates`))).rejects.toThrow(/permission denied/);
      await expect(
        asRole(db, role, () => db.query(`INSERT INTO blocked_dates (start_date, end_date) VALUES ('2031-06-01','2031-06-02')`))
      ).rejects.toThrow(/permission denied/);
    }
    await expect(
      db.query(`INSERT INTO blocked_dates (start_date, end_date) VALUES ('2031-02-02','2031-02-01')`)
    ).rejects.toThrow(/check constraint/);
    await expect(
      db.query(`INSERT INTO blocked_dates (start_date, end_date) VALUES ('2031-01-01','2033-01-01')`)
    ).rejects.toThrow(/check constraint/);
    await expect(
      db.query(`INSERT INTO blocked_dates (start_date, end_date, reason) VALUES ('2031-01-01','2031-01-02', $1)`, ['x'.repeat(201)])
    ).rejects.toThrow(/check constraint/);
  }, 60_000);

  it('closed days show up as unavailable even with free capacity', async () => {
    const db = await createTestDb();
    await db.query(`INSERT INTO blocked_dates (start_date, end_date) VALUES ('2031-05-10','2031-05-12')`);
    const r = await asRole(db, 'service_role', () =>
      db.query<{ unavailable_date: string }>(`SELECT unavailable_date FROM get_unavailable_dates('2031-05-08','2031-05-14') ORDER BY 1`)
    );
    const days = r.rows.map((x) => new Date(x.unavailable_date).toISOString().slice(0, 10));
    expect(days).toEqual(['2031-05-10', '2031-05-11', '2031-05-12']);
  }, 60_000);

  it('nobody can book or move a booking onto closed days; other days still work', async () => {
    const db = await createTestDb();
    const c = await seedClient(db, '+995500000001');
    await db.query(`INSERT INTO blocked_dates (start_date, end_date) VALUES ('2031-05-10','2031-05-12')`);

    // starts before and spans a closed day
    await expect(book(db, c, '2031-05-09', '2031-05-10')).rejects.toThrow(/приём закрыт/);
    // inside the closed range
    await expect(book(db, c, '2031-05-11', '2031-05-11', 'confirmed')).rejects.toThrow(/приём закрыт/);
    // check function reports the same reason
    const chk = await db.query<{ can_book: boolean; reason: string }>(
      `SELECT can_book, reason FROM check_booking_availability('2031-05-12','2031-05-13', NULL)`
    );
    expect(chk.rows[0].can_book).toBe(false);
    expect(chk.rows[0].reason).toMatch(/2031-05-12/);

    // free days next to the block are fine
    const ok = await book(db, c, '2031-05-08', '2031-05-09');
    await expect(
      db.query(`UPDATE bookings SET end_date = '2031-05-10' WHERE id = $1`, [ok])
    ).rejects.toThrow(/приём закрыт/);
    await book(db, c, '2031-05-13', '2031-05-14');
  }, 60_000);

  it('closing days never breaks an existing booking inside them', async () => {
    const db = await createTestDb();
    const c = await seedClient(db, '+995500000002');
    const id = await book(db, c, '2031-07-01', '2031-07-05');
    // admin closes the range afterwards: no error, the booking stays
    await db.query(`INSERT INTO blocked_dates (start_date, end_date) VALUES ('2031-07-02','2031-07-03')`);
    // noting and cancelling still work (days / dog / owner unchanged)
    await db.query(`UPDATE bookings SET notes = 'ok' WHERE id = $1`, [id]);
    // since 024 confirming a request re-checks the days, so closed days refuse it
    await expect(
      db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [id])
    ).rejects.toThrow(/приём закрыт/);
    // an already confirmed booking inside newly closed days is left alone
    const c2 = await seedClient(db, '+995500000012');
    const conf = await book(db, c2, '2031-07-10', '2031-07-12', 'confirmed');
    await db.query(`INSERT INTO blocked_dates (start_date, end_date) VALUES ('2031-07-11','2031-07-11')`);
    await db.query(`UPDATE bookings SET notes = 'still fine' WHERE id = $1`, [conf]);
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [id]);
    const row = await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [id]);
    expect(row.rows[0].status).toBe('cancelled');
  }, 60_000);

  it('reopening (deleting the block) frees the days again', async () => {
    const db = await createTestDb();
    const c = await seedClient(db, '+995500000003');
    const b = await db.query<{ id: string }>(
      `INSERT INTO blocked_dates (start_date, end_date) VALUES ('2031-08-01','2031-08-03') RETURNING id`
    );
    await expect(book(db, c, '2031-08-02', '2031-08-02')).rejects.toThrow(/приём закрыт/);
    await db.query(`DELETE FROM blocked_dates WHERE id = $1`, [b.rows[0].id]);
    await book(db, c, '2031-08-02', '2031-08-02');
  }, 60_000);

  it('rollback script restores the 019 behaviour and drops the table', async () => {
    const db = await createTestDb();
    const c = await seedClient(db, '+995500000004');
    await db.query(`INSERT INTO blocked_dates (start_date, end_date) VALUES ('2031-09-01','2031-09-03')`);
    await expect(book(db, c, '2031-09-02', '2031-09-02')).rejects.toThrow(/приём закрыт/);

    await db.exec(readFileSync(join(__dirname, '..', '..', 'supabase', 'rollback', '023_rollback.sql'), 'utf8'));

    const gone = await db.query<{ t: string | null }>(`SELECT to_regclass('public.blocked_dates')::text AS t`);
    expect(gone.rows[0].t).toBeNull();
    await book(db, c, '2031-09-02', '2031-09-02'); // closed days no longer exist
  }, 60_000);
});
