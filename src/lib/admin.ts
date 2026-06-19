// ============================================
// Admin gating (server-only)
// ============================================

import { createClient } from '@supabase/supabase-js';
import { createSupabaseServer } from '@/lib/supabase/server';

function adminDb() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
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
