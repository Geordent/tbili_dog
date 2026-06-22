// ============================================
// API: Admin business settings (prices, discounts, capacity, contacts)
// Admin-only. Reads/writes the services and app_settings tables.
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { getAdminContext } from '@/lib/admin';

function adminDb() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

const settingsSchema = z.object({
  services: z.array(
    z.object({
      id: z.enum(['hotel', 'daycare', 'grooming']),
      price_per_day: z.number().min(0).max(100000),
      min_days: z.number().int().min(1).max(365),
      active: z.boolean(),
      // Per-service negotiable price. Defaulted so older clients keep working.
      price_on_request: z.boolean().default(false),
    })
  ),
  settings: z.object({
    week_discount: z.number().int().min(0).max(100),
    second_pet_discount: z.number().int().min(0).max(100),
    max_capacity: z.number().int().min(1).max(1000),
    max_per_owner: z.number().int().min(1).max(1000),
    contact_phone: z.string().max(50),
    contact_instagram: z.string().max(100),
    contact_telegram: z.string().max(100),
    // Global pricing mode. Defaulted for backward compatibility.
    pricing_mode: z.enum(['fixed', 'on_request']).default('fixed'),
    // Landing hero announcement. Capped so it never breaks the badge layout.
    announcement: z.string().max(120).default(''),
  }),
});

// GET current services + settings (admin only)
export async function GET() {
  const admin = await getAdminContext();
  if (!admin) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const db = adminDb();
  const [{ data: services }, { data: settings }] = await Promise.all([
    db.from('services').select('id, price_per_day, min_days, active, sort_order, price_on_request').order('sort_order'),
    db.from('app_settings').select('*').eq('id', 1).maybeSingle(),
  ]);

  return NextResponse.json({ services: services ?? [], settings });
}

// PUT update services + settings (admin only)
export async function PUT(request: NextRequest) {
  const admin = await getAdminContext();
  if (!admin) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await request.json();
  const parsed = settingsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const db = adminDb();
  const { services, settings } = parsed.data;

  // Update each service price/min_days/active
  for (const s of services) {
    const { error } = await db
      .from('services')
      .update({
        price_per_day: s.price_per_day,
        min_days: s.min_days,
        active: s.active,
        price_on_request: s.price_on_request,
      })
      .eq('id', s.id);
    if (error) {
      console.error('[ADMIN] service update error:', error);
      return NextResponse.json({ error: 'Failed to update services' }, { status: 500 });
    }
  }

  // Update the single settings row
  const { error: settingsError } = await db
    .from('app_settings')
    .update({
      week_discount: settings.week_discount,
      second_pet_discount: settings.second_pet_discount,
      max_capacity: settings.max_capacity,
      max_per_owner: settings.max_per_owner,
      contact_phone: settings.contact_phone,
      contact_instagram: settings.contact_instagram,
      contact_telegram: settings.contact_telegram,
      pricing_mode: settings.pricing_mode,
      announcement: settings.announcement,
    })
    .eq('id', 1);

  if (settingsError) {
    console.error('[ADMIN] settings update error:', settingsError);
    return NextResponse.json({ error: 'Failed to update settings' }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
