// Migration 028: statistics of requests refused by the site.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTestDb, asRole } from './harness';

const insert = `INSERT INTO booking_refusals (reason, service, start_date, end_date, source, client_key)
               VALUES ($1, $2, $3, $4, $5, $6)`;

describe('028: booking_refusals', () => {
  it('server writes and reads; browsers can neither read nor write', async () => {
    const db = await createTestDb();
    await asRole(db, 'service_role', () => db.query(insert, ['no_spots', 'hotel', '2031-05-10', '2031-05-12', 'site', 'abc']));
    const r = await asRole(db, 'service_role', () => db.query<{ n: number }>(`SELECT count(*)::int AS n FROM booking_refusals`));
    expect(r.rows[0].n).toBe(1);
    for (const role of ['anon', 'authenticated'] as const) {
      await expect(asRole(db, role, () => db.query(`SELECT * FROM booking_refusals`))).rejects.toThrow(/permission denied/);
      await expect(
        asRole(db, role, () => db.query(insert, ['no_spots', 'hotel', '2031-05-10', '2031-05-10', 'site', null]))
      ).rejects.toThrow(/permission denied/);
    }
  }, 60_000);

  it('rejects nonsense even if the API is bypassed', async () => {
    const db = await createTestDb();
    await expect(db.query(insert, ['spam', 'hotel', '2031-05-10', '2031-05-10', 'site', null])).rejects.toThrow(/check constraint/);
    await expect(db.query(insert, ['closed', 'walks', '2031-05-10', '2031-05-10', 'site', null])).rejects.toThrow(/check constraint/);
    await expect(db.query(insert, ['closed', 'hotel', '2031-05-12', '2031-05-10', 'lead', null])).rejects.toThrow(/check constraint/);
    await expect(db.query(insert, ['closed', 'hotel', '2031-05-10', '2031-05-10', 'lead', 'x'.repeat(65)])).rejects.toThrow(/check constraint/);
  }, 60_000);

  it('verify script is all true; rollback drops the table', async () => {
    const db = await createTestDb();
    const v = await db.query<Record<string, boolean>>(readFileSync(join(__dirname, '../../supabase/checks/028_verify.sql'), 'utf8'));
    for (const [k, val] of Object.entries(v.rows[0])) expect(val, k).toBe(true);
    await db.exec(readFileSync(join(__dirname, '../../supabase/rollback/028_rollback.sql'), 'utf8'));
    const t = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name = 'booking_refusals'`);
    expect(t.rows[0].n).toBe(0);
  }, 60_000);
});
