// ============================================
// API: Profile Management
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';

// Untyped client for flexible operations
async function getAuthenticatedUser() {
  const { createSupabaseServer } = await import('@/lib/supabase/server');
  const supabase = await createSupabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  return user;
}

function getAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

const updateProfileSchema = z.object({
  fullName: z.string().min(2).max(100),
  phone: z.string().min(5).max(20), // More flexible phone validation
});

// GET current user's profile
export async function GET() {
  try {
    const user = await getAuthenticatedUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const supabase = getAdminClient();

    const { data: profile, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('auth_user_id', user.id)
      .single();

    if (error) {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
    }

    return NextResponse.json({ profile });
  } catch (error) {
    console.error('Profile GET error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// UPDATE or CREATE current user's profile (upsert pattern)
export async function PUT(request: NextRequest) {
  try {
    const user = await getAuthenticatedUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const validationResult = updateProfileSchema.safeParse(body);

    if (!validationResult.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validationResult.error.flatten() },
        { status: 400 }
      );
    }

    const { fullName, phone } = validationResult.data;

    const supabase = getAdminClient();

    // Check if profile exists
    const { data: existingProfile } = await supabase
      .from('profiles')
      .select('id')
      .eq('auth_user_id', user.id)
      .single();

    let profile;
    let error;

    if (existingProfile) {
      // Update existing profile
      const result = await supabase
        .from('profiles')
        .update({
          full_name: fullName,
          phone: phone,
        })
        .eq('auth_user_id', user.id)
        .select()
        .single();
      profile = result.data;
      error = result.error;
    } else {
      // Create new profile
      const result = await supabase
        .from('profiles')
        .insert({
          auth_user_id: user.id,
          full_name: fullName,
          phone: phone,
        })
        .select()
        .single();
      profile = result.data;
      error = result.error;
    }

    if (error) {
      console.error('Profile save error:', error);
      return NextResponse.json({ error: 'Failed to save profile' }, { status: 500 });
    }

    // ============================================
    // SYNC PHONE TO TELEGRAM_THREADS
    // Try to link profile with telegram thread by matching phone
    // ============================================
    if (profile && phone) {
      const normalizedPhone = phone.replace(/\D/g, ''); // Keep only digits
      const phoneLastDigits = normalizedPhone.slice(-9);

      try {
        // Find telegram_threads with matching phone (last 9 digits)
        const { data: threads } = await supabase
          .from('telegram_threads')
          .select('telegram_user_id, phone')
          .not('phone', 'is', null);

        if (threads) {
          for (const thread of threads) {
            if (thread.phone) {
              const threadPhone = thread.phone.replace(/\D/g, '');
              if (threadPhone.slice(-9) === phoneLastDigits) {
                // Found matching thread - link profile
                await supabase
                  .from('telegram_threads')
                  .update({ profile_id: profile.id })
                  .eq('telegram_user_id', thread.telegram_user_id);
                console.log(`[PROFILE] Linked profile ${profile.id} to telegram thread`);
                break;
              }
            }
          }
        }

        // Also try to update telegram_threads if user's phone is there but profile not linked
        // This handles the case where telegram_threads has phone but no profile_id
        await supabase
          .from('telegram_threads')
          .update({
            phone: normalizedPhone,
            profile_id: profile.id
          })
          .eq('profile_id', profile.id);

      } catch (syncError) {
        // Don't fail the request if sync fails
        console.error('[PROFILE] Telegram sync error:', syncError);
      }
    }

    return NextResponse.json({ profile });
  } catch (error) {
    console.error('Profile PUT error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
