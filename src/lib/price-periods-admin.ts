// Server-only: read all seasonal price periods for the admin UI / API.
import { createClient } from '@supabase/supabase-js';
import type { PricePeriod } from '@/lib/pricing-calc';

export interface AdminPricePeriod extends PricePeriod {
  created_at?: string;
}

export async function listPeriods(): Promise<AdminPricePeriod[]> {
  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
  const { data } = await db
    .from('price_periods')
    .select('id, label, start_date, end_date, adjust_percent, service_id, active, created_at')
    .order('start_date', { ascending: false });
  return ((data as AdminPricePeriod[]) ?? []).map((p) => ({
    ...p,
    adjust_percent: Number(p.adjust_percent),
  }));
}
