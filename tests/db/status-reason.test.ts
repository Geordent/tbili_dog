import { describe, it, expect } from 'vitest';
import { createTestDb, asRole, book } from './harness';

describe('021: booking status_reason', () => {
  it('client sees the reason on their own booking; length is bounded', async () => {
    const db = await createTestDb();
    const uid = '22222222-2222-2222-2222-222222222222';
    await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'c@example.com')`, [uid]);
    const p = await db.query<{ id: string }>(
      `INSERT INTO profiles (auth_user_id, full_name, phone) VALUES ($1, 'C', '+995522222222') RETURNING id`, [uid]
    );
    const pet = await db.query<{ id: string }>(
      `INSERT INTO pets (owner_id, name) VALUES ($1, 'Rex') RETURNING id`, [p.rows[0].id]
    );
    const id = await book(db, { profileId: p.rows[0].id, petId: pet.rows[0].id }, '2031-07-01', '2031-07-02');
    await db.query(`UPDATE bookings SET status = 'rejected', status_reason = 'Нет мест' WHERE id = $1`, [id]);

    const seen = await asRole(db, 'authenticated', () =>
      db.query<{ status: string; status_reason: string }>(`SELECT status, status_reason FROM bookings`), uid
    );
    expect(seen.rows).toEqual([{ status: 'rejected', status_reason: 'Нет мест' }]);

    await expect(
      db.query(`UPDATE bookings SET status_reason = $2 WHERE id = $1`, [id, 'x'.repeat(301)])
    ).rejects.toThrow(/check constraint/);
  }, 60_000);
});
