// ============================================
// API: Profile Management
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { phoneRegex } from '@/lib/validations';
import { toFullPhone } from '@/lib/phone';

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
  phone: z.string().min(1).max(20).regex(phoneRegex, 'Invalid phone number'),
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

    // Never expose the single-use Telegram connect token via the profile API.
    if (profile) {
      const p = profile as Record<string, unknown>;
      delete p.telegram_connect_token;
      delete p.telegram_connect_expires_at;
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
      // UNIQUE(phone): the number already belongs to another client (often their
      // own earlier guest booking). Say so instead of a generic 500. Merging the
      // guest record into the account needs phone verification (planned).
      if ((error as { code?: string }).code === '23505') {
        return NextResponse.json(
          {
            error:
              'Этот номер уже есть в нашей базе. Напишите нам в Telegram, мы привяжем его к вашему аккаунту.',
            code: 'phone_taken',
          },
          { status: 409 }
        );
      }
      console.error('Profile save error:', error);
      return NextResponse.json({ error: 'Failed to save profile' }, { status: 500 });
    }

    // ============================================
    // SYNC PHONE TO TELEGRAM_THREADS
    // Try to link profile with telegram thread by matching phone
    // ============================================
    if (profile && phone) {
      const fullPhone = toFullPhone(phone); // canonical international digits

      try {
        // Find the telegram_thread for this exact phone. Exact equality (not a
        // last-9-digits suffix) so we never link a stranger who happens to share
        // the same trailing digits under a different country code.
        const { data: matchedThread } = await supabase
          .from('telegram_threads')
          .select('telegram_user_id')
          .eq('phone', fullPhone)
          // Only claim a thread nobody owns yet. The phone here is typed by the
          // user and NOT verified, so re-pointing a thread already linked to
          // another profile would redirect that person's notifications.
          .is('profile_id', null)
          .limit(1)
          .maybeSingle();

        if (matchedThread) {
          await supabase
            .from('telegram_threads')
            .update({ profile_id: profile.id })
            .eq('telegram_user_id', matchedThread.telegram_user_id);
          console.log(`[PROFILE] Linked profile ${profile.id} to telegram thread`);
        }

        // Also normalise the phone on any thread already linked to this profile,
        // so stored numbers converge to the canonical form.
        await supabase
          .from('telegram_threads')
          .update({
            phone: fullPhone,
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
