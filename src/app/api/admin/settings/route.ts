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
      // "from X / day" on the site (display only).
      price_from: z.boolean().default(false),
      // Home visits: minimum length of one visit, 30-minute steps (migration 026).
      min_visit_minutes: z.number().int().min(30).max(600).multipleOf(30).optional(),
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
    announcement: z.string().max(250).default(''), // shown as a ticker on the landing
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
    db.from('services').select('id, price_per_day, min_days, active, sort_order, price_on_request, price_from, min_visit_minutes').order('sort_order'),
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

  // Apply all service + settings updates in a single transaction (see
  // migration 016). Previously these were separate REST UPDATEs, so a partial
  // failure could leave prices and capacity inconsistent.
  const { error } = await db.rpc('update_business_settings', {
    p_services: services,
    p_settings: settings,
  });

  if (error) {
    console.error('[ADMIN] settings update error:', error);
    return NextResponse.json({ error: 'Failed to update settings' }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
