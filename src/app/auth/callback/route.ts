// ============================================
// OAuth Callback Handler
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  const next = searchParams.get('next') ?? '/dashboard';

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
        // Check if profile exists for this auth user
        const { data: existingProfile } = await supabase
          .from('profiles')
          .select('id')
          .eq('auth_user_id', user.id)
          .single();

        if (existingProfile) {
          // Update existing profile with metadata from registration
          const { error: updateError } = await supabase
            .from('profiles')
            .update({
              full_name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'User',
              phone: user.user_metadata?.phone || '',
            })
            .eq('auth_user_id', user.id);

          if (updateError) {
            console.error('Profile update error:', updateError);
          }
        } else {
          // Create new profile
          const { error: insertError } = await supabase
            .from('profiles')
            .insert({
              auth_user_id: user.id,
              full_name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'User',
              phone: user.user_metadata?.phone || '',
            });

          if (insertError) {
            console.error('Profile insert error:', insertError);
          }
        }
      }

      return NextResponse.redirect(`${origin}${next}`);
    }
  }

  // Return to home if error
  return NextResponse.redirect(`${origin}/`);
}
