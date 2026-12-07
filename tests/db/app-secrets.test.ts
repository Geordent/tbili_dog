import { describe, it, expect } from 'vitest';
import { createTestDb, asRole } from './harness';

describe('022: app_secrets', () => {
  it('only service_role can read or write; key is whitelisted', async () => {
    const db = await createTestDb();
    await asRole(db, 'service_role', () =>
      db.query(`INSERT INTO app_secrets (key, value_enc) VALUES ('telegram_bot_token', 'v1.x.y.z')`)
    );
    for (const role of ['anon', 'authenticated'] as const) {
      await expect(asRole(db, role, () => db.query(`SELECT * FROM app_secrets`))).rejects.toThrow(/permission denied/);
      await expect(
        asRole(db, role, () => db.query(`UPDATE app_secrets SET value_enc = 'evil'`))
      ).rejects.toThrow(/permission denied/);
    }
    const r = await asRole(db, 'service_role', () => db.query<{ value_enc: string }>(`SELECT value_enc FROM app_secrets`));
    expect(r.rows[0].value_enc).toBe('v1.x.y.z');
    await expect(
      db.query(`INSERT INTO app_secrets (key, value_enc) VALUES ('anything_else', 'x')`)
    ).rejects.toThrow(/check constraint/);
  }, 60_000);
});
