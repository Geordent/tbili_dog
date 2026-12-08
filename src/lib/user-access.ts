// Rules for admin actions on a client's login account (/admin/clients).
// Pure functions, unit-tested in tests/user-access.test.ts.

export const MIN_ADMIN_SET_PASSWORD = 8;
export const MAX_PASSWORD = 72; // bcrypt limit used by Supabase Auth

export function validateNewPassword(pw: string): string | null {
  if (pw.length < MIN_ADMIN_SET_PASSWORD) {
    return `Пароль должен быть не короче ${MIN_ADMIN_SET_PASSWORD} символов`;
  }
  if (pw.length > MAX_PASSWORD) return 'Пароль слишком длинный';
  if (pw.trim() !== pw) return 'Уберите пробелы в начале и в конце пароля';
  return null;
}

export interface AccessTarget {
  profileId: string;
  authUserId: string | null;
  isAdmin: boolean;
  bookingsCount: number;
}

export type DeletePlan =
  | { ok: false; error: string }
  // Delete the login only; keep the profile, pets and bookings as a guest client.
  | { ok: true; mode: 'unlink' }
  // No bookings: delete the login, the profile (and its pets) go with it.
  | { ok: true; mode: 'full' };

/**
 * Deleting an auth user CASCADEs to profiles -> pets -> bookings
 * (base schema: profiles.auth_user_id ... ON DELETE CASCADE). Never lose
 * booking history: a client with bookings keeps the profile, only the login
 * goes away.
 */
export function planAccountDelete(target: AccessTarget, selfProfileId: string): DeletePlan {
  if (!target.authUserId) return { ok: false, error: 'У клиента нет аккаунта для входа' };
  if (target.profileId === selfProfileId) return { ok: false, error: 'Нельзя удалить свой аккаунт' };
  if (target.isAdmin) {
    return { ok: false, error: 'Это администратор. Сначала снимите роль в разделе «Администраторы».' };
  }
  return target.bookingsCount > 0 ? { ok: true, mode: 'unlink' } : { ok: true, mode: 'full' };
}
