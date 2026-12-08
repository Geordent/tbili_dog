// Migration 025: database-side rate limits for the public booking forms.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { createTestDb, asRole } from './harness';

async function submit(db: PGlite, ip: string | null, phone: string | null, kind = 'lead') {
  const r = await asRole(db, 'service_role', () =>
    db.query<{ r: string }>(`SELECT register_form_submission($1, $2, $3, 3, 10) AS r`, [kind, ip, phone])
  );
  return r.rows[0].r;
}

describe('025: form rate limits', () => {
  it('allows 3 per phone per hour, then refuses that phone only', async () => {
    const db = await createTestDb();
    for (let i = 0; i < 3; i++) expect(await submit(db, `ip${i}`, '995555000001')).toBe('ok');
    expect(await submit(db, 'ip9', '995555000001')).toBe('phone_limit');
    expect(await submit(db, 'ip9', '995555000002')).toBe('ok');
    // refused attempts are not recorded
    const n = await db.query<{ n: number }>(`SELECT count(*)::int n FROM form_submissions WHERE phone = '995555000001'`);
    expect(n.rows[0].n).toBe(3);
  }, 60_000);

  it('allows 10 per IP per hour across phones', async () => {
    const db = await createTestDb();
    for (let i = 0; i < 10; i++) expect(await submit(db, 'same-ip', `99555500${String(i).padStart(4, '0')}`)).toBe('ok');
    expect(await submit(db, 'same-ip', '995555009999')).toBe('ip_limit');
    expect(await submit(db, 'other-ip', '995555009999')).toBe('ok');
  }, 60_000);

  it('old submissions do not count and are cleaned up', async () => {
    const db = await createTestDb();
    for (let i = 0; i < 3; i++) await submit(db, 'ip', '995555000003');
    await db.exec(`UPDATE form_submissions SET created_at = now() - interval '2 hours'`);
    expect(await submit(db, 'ip', '995555000003')).toBe('ok');
    await db.exec(`UPDATE form_submissions SET created_at = now() - interval '8 days'`);
    await submit(db, 'ip2', '995555000004');
    const n = await db.query<{ n: number }>(`SELECT count(*)::int n FROM form_submissions`);
    expect(n.rows[0].n).toBe(1);
  }, 60_000);

  it('works without IP or phone and rejects unknown kinds', async () => {
    const db = await createTestDb();
    expect(await submit(db, null, null)).toBe('ok');
    await expect(submit(db, 'ip', '1', 'spam')).rejects.toThrow(/unknown kind/);
  }, 60_000);

  it('is server-only', async () => {
    const db = await createTestDb();
    for (const role of ['anon', 'authenticated'] as const) {
      await expect(
        asRole(db, role, () => db.query(`SELECT register_form_submission('lead', 'x', '1')`))
      ).rejects.toThrow(/permission denied/);
      await expect(asRole(db, role, () => db.query(`SELECT * FROM form_submissions`))).rejects.toThrow(/permission denied/);
    }
  }, 60_000);

  it('verify script is all true and rollback removes everything', async () => {
    const db = await createTestDb();
    const v = await db.query<Record<string, boolean>>(
      readFileSync(join(__dirname, '../../supabase/checks/025_verify.sql'), 'utf8')
    );
    for (const [k, val] of Object.entries(v.rows[0])) expect(val, k).toBe(true);
    await db.exec(readFileSync(join(__dirname, '../../supabase/rollback/025_rollback.sql'), 'utf8'));
    const t = await db.query<{ t: string | null }>(`SELECT to_regclass('public.form_submissions')::text AS t`);
    expect(t.rows[0].t).toBeNull();
  }, 60_000);
});
