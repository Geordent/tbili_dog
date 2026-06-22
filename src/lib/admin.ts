// ============================================
// Admin gating (server-only)
// ============================================

import { createClient, type User } from '@supabase/supabase-js';
import { createSupabaseServer } from '@/lib/supabase/server';

function adminDb() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

/**
 * Fetch every auth user across pages. The admin API caps `perPage` at 1000, so
 * a single call silently dropped users beyond the first 1000 (an admin on page
 * 2 became unfindable / showed a blank email). The 50-page guard caps the loop
 * at 50k users — far beyond this business — so a misbehaving API can't spin
 * forever.
 */
async function listAllAuthUsers(): Promise<User[]> {
  const db = adminDb();
  const all: User[] = [];
  for (let page = 1; page <= 50; page++) {
    const { data } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    const users = data?.users ?? [];
    all.push(...users);
    if (users.length < 1000) break;
  }
  return all;
}

export interface AdminContext {
  userId: string;
  profileId: string;
  fullName: string | null;
}

/**
 * Returns the admin context if the current session belongs to a profile with
 * role = 'admin', otherwise null. Use in admin pages and API routes.
 */
export async function getAdminContext(): Promise<AdminContext | null> {
  const supabase = await createSupabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await adminDb()
    .from('profiles')
    .select('id, role, full_name')
    .eq('auth_user_id', user.id)
    .single();

  if (!profile || profile.role !== 'admin') return null;

  return { userId: user.id, profileId: profile.id, fullName: profile.full_name };
}

export interface AdminInfo {
  profileId: string;
  authUserId: string;
  email: string;
  fullName: string | null;
}

/**
 * All profiles with role='admin', enriched with their auth email.
 */
export async function listAdmins(): Promise<AdminInfo[]> {
  const db = adminDb();
  const { data: profiles } = await db
    .from('profiles')
    .select('id, auth_user_id, full_name')
    .eq('role', 'admin')
    .order('created_at', { ascending: true });
  if (!profiles?.length) return [];

  const emailById = new Map<string, string>();
  for (const u of await listAllAuthUsers()) emailById.set(u.id, u.email ?? '');

  return profiles.map((p) => ({
    profileId: p.id as string,
    authUserId: p.auth_user_id as string,
    email: emailById.get(p.auth_user_id as string) ?? '',
    fullName: (p.full_name as string | null) ?? null,
  }));
}

/** Find a registered auth user by email (case-insensitive), or null. */
export async function findAuthUserByEmail(
  email: string
): Promise<{ id: string; email: string; fullName: string | null } | null> {
  const target = email.trim().toLowerCase();
  const u = (await listAllAuthUsers()).find(
    (x) => (x.email ?? '').toLowerCase() === target
  );
  if (!u) return null;
  const meta = (u.user_metadata ?? {}) as { full_name?: string; name?: string };
  return { id: u.id, email: u.email ?? '', fullName: meta.full_name || meta.name || null };
}
