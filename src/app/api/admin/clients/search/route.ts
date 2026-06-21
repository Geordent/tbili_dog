// ============================================
// API: Admin client search (for the manual-booking picker)
// Admin-only. Matches profiles by name or phone; returns their pets.
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getAdminContext } from '@/lib/admin';

function adminDb() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

export async function GET(request: NextRequest) {
  const admin = await getAdminContext();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const q = (new URL(request.url).searchParams.get('q') || '').trim();
  if (q.length < 2) return NextResponse.json({ clients: [] });

  // Escape PostgREST ilike wildcards/commas in the user input.
  const safe = q.replace(/[%,]/g, ' ');
  const db = adminDb();
  const { data } = await db
    .from('profiles')
    .select('id, full_name, phone, telegram_username, pets:pets(name, breed)')
    .or(`full_name.ilike.%${safe}%,phone.ilike.%${safe}%`)
    .order('created_at', { ascending: false })
    .limit(8);

  const clients = (data ?? []).map((p) => ({
    id: p.id,
    fullName: p.full_name,
    phone: p.phone,
    telegramUsername: p.telegram_username ?? null,
    pets: (p.pets ?? []).map((x: { name: string; breed: string | null }) => ({
      name: x.name,
      breed: x.breed ?? null,
    })),
  }));

  return NextResponse.json({ clients });
}
