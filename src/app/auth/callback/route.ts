// ============================================
// OAuth Callback Handler
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { safeReturnTo } from '@/lib/return-to';
import { createServerClient } from '@supabase/ssr';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { alertAdmin } from '@/lib/alert';
import { authErrorKey } from '@/lib/auth-errors';

// Admin client to bypass RLS for profile creation
function getAdminClient() {
  return createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

export async function GET(request: NextRequest) {
  const { searchParams, origin: requestOrigin } = new URL(request.url);
  const code = searchParams.get('code');
  // Only allow internal same-origin paths to prevent open redirects: a single
  // leading slash (not protocol-relative `//`), no scheme, no backslash.
  const rawNext = searchParams.get('next') ?? '/dashboard';
  const next = safeReturnTo(rawNext) ?? '/dashboard';
  const errorParam = searchParams.get('error');
  const errorDescription = searchParams.get('error_description');

  // Use NEXT_PUBLIC_SITE_URL if available, otherwise fall back to request origin
  // This ensures redirects work correctly in production even if Supabase sends to wrong URL
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || requestOrigin;

  // Handle OAuth errors
  if (errorParam) {
    console.error('OAuth error:', errorParam, errorDescription);
    return NextResponse.redirect(`${siteUrl}/auth/login?error=${encodeURIComponent(errorDescription || errorParam)}`);
  }

  if (code) {
    const cookieStore = await cookies();

    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        cookies: {
          getAll() {
            return cookieStore.getAll();
          },
          setAll(cookiesToSet) {
            try {
              cookiesToSet.forEach(({ name, value, options }) =>
                cookieStore.set(name, value, options)
              );
            } catch {
              // Silent fail for edge cases
            }
          },
        },
      }
    );

    const { error } = await supabase.auth.exchangeCodeForSession(code);

    if (!error) {
      // Get user data and create/update profile
      const { data: { user } } = await supabase.auth.getUser();

      if (user) {
        // Extract name from different OAuth providers
        // Google provides: full_name, name, given_name, family_name
        // Email/Password provides: full_name from registration
        const metadata = user.user_metadata || {};
        const fullName =
          metadata.full_name ||
          metadata.name ||
          (metadata.given_name && metadata.family_name
            ? `${metadata.given_name} ${metadata.family_name}`
            : null) ||
          user.email?.split('@')[0] ||
          'User';

        // Use admin client to bypass RLS for profile operations
        const supabaseAdmin = getAdminClient();

        // Check if profile exists for this auth user
        const { data: existingProfile } = await supabaseAdmin
          .from('profiles')
          .select('id, full_name, phone')
          .eq('auth_user_id', user.id)
          .single();

        if (existingProfile) {
          // Only update if current values are empty or default
          const shouldUpdateName = !existingProfile.full_name || existingProfile.full_name === 'User';

          if (shouldUpdateName) {
            const { error: updateError } = await supabaseAdmin
              .from('profiles')
              .update({
                full_name: fullName,
              })
              .eq('auth_user_id', user.id);

            if (updateError) {
              console.error('Profile update error:', updateError);
            }
          }
        } else {
          // Create new profile for OAuth user
          const { error: insertError } = await supabaseAdmin
            .from('profiles')
            .insert({
              auth_user_id: user.id,
              full_name: fullName,
              // NULL, not '': profiles.phone is UNIQUE, so '' collided for every
              // OAuth user after the first (migration 019 made the column nullable).
              phone: metadata.phone || null,
            });

          if (insertError) {
            await alertAdmin('auth/profile-insert', insertError, { userId: user.id });
          }
        }
      }

      // Redirect to the intended destination
      const redirectUrl = next.startsWith('/') ? `${siteUrl}${next}` : `${siteUrl}/${next}`;
      return NextResponse.redirect(redirectUrl);
    } else {
      // Sign-in started in one browser and finished in another (typically
      // Telegram's built-in browser): not a failure of ours. Send the client to
      // the login page with a hint instead of the home page.
      if (authErrorKey(error) === 'openInBrowser') {
        return NextResponse.redirect(`${siteUrl}/auth/login?hint=open-in-browser`);
      }
      console.error('Code exchange error:', error);
    }
  }

  // Return to home if error
  return NextResponse.redirect(`${siteUrl}/`);
}
