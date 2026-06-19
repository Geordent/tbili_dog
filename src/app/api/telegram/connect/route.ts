// ============================================
// API: Generate a one-time Telegram connect link
// Returns a short-lived deep-link the user opens to link their Telegram.
// ============================================

import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'crypto';

function getAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

const TOKEN_TTL_MINUTES = 15;
const BOT_USERNAME = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || 'TbiliDogBot';

export async function GET() {
  try {
    const { createSupabaseServer } = await import('@/lib/supabase/server');
    const supabase = await createSupabaseServer();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const admin = getAdminClient();

    // Ensure a profile exists for this auth user
    const { data: profile } = await admin
      .from('profiles')
      .select('id')
      .eq('auth_user_id', user.id)
      .single();

    if (!profile) {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
    }

    // Issue a fresh single-use token with a short TTL
    const token = randomUUID();
    const expiresAt = new Date(Date.now() + TOKEN_TTL_MINUTES * 60_000).toISOString();

    const { error } = await admin
      .from('profiles')
      .update({
        telegram_connect_token: token,
        telegram_connect_expires_at: expiresAt,
      })
      .eq('id', profile.id);

    if (error) {
      console.error('[CONNECT] Failed to store connect token:', error);
      return NextResponse.json({ error: 'Failed to create link' }, { status: 500 });
    }

    const url = `https://t.me/${BOT_USERNAME}?start=${token}`;
    return NextResponse.json({ url, expiresAt });
  } catch (error) {
    console.error('[CONNECT] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
