import { describe, it, expect } from 'vitest';
import { planAccountDelete, validateNewPassword } from '@/lib/user-access';

const base = { profileId: 'p1', authUserId: 'u1', isAdmin: false, bookingsCount: 0 };

describe('planAccountDelete', () => {
  it('client without bookings: full delete', () => {
    expect(planAccountDelete(base, 'admin')).toEqual({ ok: true, mode: 'full' });
  });

  it('client with bookings: only the login goes, history stays', () => {
    expect(planAccountDelete({ ...base, bookingsCount: 3 }, 'admin')).toEqual({ ok: true, mode: 'unlink' });
  });

  it('never deletes admins, yourself or guests without a login', () => {
    expect(planAccountDelete({ ...base, isAdmin: true }, 'admin').ok).toBe(false);
    expect(planAccountDelete(base, 'p1').ok).toBe(false);
    expect(planAccountDelete({ ...base, authUserId: null }, 'admin').ok).toBe(false);
  });
});

describe('validateNewPassword', () => {
  it('accepts a normal password', () => {
    expect(validateNewPassword('k7Rm2pQx9a')).toBeNull();
  });
  it('rejects short, too long and padded passwords', () => {
    expect(validateNewPassword('short')).toMatch(/не короче/);
    expect(validateNewPassword('x'.repeat(73))).toMatch(/длинный/);
    expect(validateNewPassword(' abcdefgh1')).toMatch(/пробелы/);
  });
});
