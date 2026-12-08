// ============================================
// Dashboard Page (Personal Cabinet)
// ============================================

import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { createClient } from '@supabase/supabase-js';
import { createSupabaseServer } from '@/lib/supabase/server';
import { getAdminContext } from '@/lib/admin';
import DashboardContent from './DashboardContent';

// Untyped admin client for flexible operations
function getAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

interface PageProps {
  params: Promise<{ locale: string }>;
}

export default async function DashboardPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const supabase = await createSupabaseServer();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect(`/${locale}/auth/login`);
  }

  // Fetch profile by auth_user_id
  const { data: profile } = await supabase
    .from('profiles')
    .select('*')
    .eq('auth_user_id', user.id)
    .single();

  // If no profile exists, create one using admin client (bypasses RLS)
  if (!profile) {
    const supabaseAdmin = getAdminClient();

    // Extract name from different OAuth providers or email signup
    const metadata = user.user_metadata || {};
    const fullName =
      metadata.full_name ||
      metadata.name ||
      (metadata.given_name && metadata.family_name
        ? `${metadata.given_name} ${metadata.family_name}`
        : null) ||
      user.email?.split('@')[0] ||
      'User';

    // Upsert (race-safe): concurrent first-load requests may each try to create
    // the profile; ignore the duplicate instead of logging a scary error.
    const createProfile = (phone: string | null) =>
      supabaseAdmin.from('profiles').upsert(
        {
          auth_user_id: user.id,
          full_name: fullName,
          // NULL, not '' — see migration 019 (UNIQUE phone collided on '').
          phone,
        },
        { onConflict: 'auth_user_id', ignoreDuplicates: true }
      );

    let { error: createError } = await createProfile(metadata.phone || null);

    // The phone from the sign-up form may already belong to another profile
    // (typically this person's earlier guest booking). Without this fallback
    // no profile was created at all and the dashboard stayed empty. Create the
    // account without a phone; the phone prompt then explains how to link it
    // (/api/profile answers phone_taken). Linking needs phone verification.
    if (createError?.code === '23505' && metadata.phone) {
      ({ error: createError } = await createProfile(null));
    }

    if (createError && createError.code !== '23505') {
      console.error('Failed to create profile:', createError);
    }
  }

  // Re-fetch profile after potential creation
  const { data: finalProfile } = await supabase
    .from('profiles')
    .select('*')
    .eq('auth_user_id', user.id)
    .single();

  // Type cast for finalProfile
  const typedProfile = finalProfile as import('@/lib/supabase/types').Database['public']['Tables']['profiles']['Row'] | null;
  const profileId = typedProfile?.id;

  // Is the current user an admin? (same source of truth as the /admin gate)
  const isAdmin = !!(await getAdminContext());

  // Fetch pets using profile.id
  const { data: pets } = profileId
    ? await supabase.from('pets').select('*').eq('owner_id', profileId)
    : { data: [] };

  // Fetch bookings with pet info using profile.id
  const { data: bookings } = profileId
    ? await supabase
        .from('bookings')
        .select(`
          *,
          pet:pets(name, breed, photo_url)
        `)
        .eq('user_id', profileId)
        .order('created_at', { ascending: false })
    : { data: [] };

  return (
    <DashboardContent
      user={user}
      profile={typedProfile}
      isAdmin={isAdmin}
      pets={(pets || []) as import('@/lib/supabase/types').Database['public']['Tables']['pets']['Row'][]}
      bookings={(bookings || []) as (import('@/lib/supabase/types').Database['public']['Tables']['bookings']['Row'] & { pet?: { name: string; breed: string | null; photo_url: string | null } })[]}
    />
  );
}
