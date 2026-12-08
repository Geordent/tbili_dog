// ============================================
// Business settings loader (server-only)
// Reads prices / discounts / capacity / contacts from the DB with a
// safe fallback to the static defaults in config/pricing.ts.
// ============================================

import { createClient } from '@supabase/supabase-js';
import { PRICING, type PricingConfig, type ServiceType } from '@/config/pricing';
import type { PricePeriod } from '@/lib/pricing-calc';
import { todayInTbilisi } from '@/lib/dates';

function db() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

export interface AppSettings {
  weekDiscount: number;
  secondPetDiscount: number;
  maxCapacity: number;
  maxPerOwner: number;
  contactPhone: string;
  contactInstagram: string;
  contactTelegram: string;
  /** 'fixed' = show calculated prices; 'on_request' = hide, price by agreement */
  pricingMode: 'fixed' | 'on_request';
  /** Optional admin-editable banner shown in the landing hero badge. '' = hidden. */
  announcement: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  weekDiscount: PRICING.discounts.weekDiscount,
  secondPetDiscount: PRICING.discounts.secondPetDiscount,
  maxCapacity: 3,
  maxPerOwner: 2,
  contactPhone: '+995 555 123 456',
  contactInstagram: 'tbilidog',
  contactTelegram: 'TbiliDogBot',
  pricingMode: 'fixed',
  announcement: '',
};

export interface ServiceRow {
  id: ServiceType;
  price_per_day: number;
  min_days: number;
  active: boolean;
  sort_order: number;
  /** This service is always price-on-request, even when global mode is 'fixed' */
  price_on_request: boolean;
  /** Show the price as "from X / day" (display only; the quote is unchanged). */
  price_from: boolean;
  /** Home visits: minimum length of one visit (minutes), migration 026. */
  min_visit_minutes?: number;
}

/** Global business settings (single row). Falls back to defaults on error. */
export async function getAppSettings(): Promise<AppSettings> {
  try {
    const { data } = await db().from('app_settings').select('*').eq('id', 1).single();
    if (!data) return DEFAULT_SETTINGS;
    return {
      weekDiscount: data.week_discount,
      secondPetDiscount: data.second_pet_discount,
      maxCapacity: data.max_capacity,
      maxPerOwner: data.max_per_owner,
      contactPhone: data.contact_phone ?? DEFAULT_SETTINGS.contactPhone,
      contactInstagram: data.contact_instagram ?? DEFAULT_SETTINGS.contactInstagram,
      contactTelegram: data.contact_telegram ?? DEFAULT_SETTINGS.contactTelegram,
      pricingMode: data.pricing_mode === 'on_request' ? 'on_request' : 'fixed',
      announcement: data.announcement ?? DEFAULT_SETTINGS.announcement,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** Active services ordered for display. Empty array on error. */
export async function getServices(): Promise<ServiceRow[]> {
  try {
    const { data } = await db()
      .from('services')
      .select('id, price_per_day, min_days, active, sort_order, price_on_request, price_from, min_visit_minutes')
      .order('sort_order', { ascending: true });
    return ((data as ServiceRow[]) ?? []).map((s) => ({ ...s, price_from: Boolean(s.price_from) }));
  } catch {
    return [];
  }
}

export interface ReviewRow {
  id: string;
  author: string;
  text: string;
  rating: number;
  source: string | null;
  sort_order: number;
  active: boolean;
}

/** Active client reviews for the landing carousel. Empty array on error. */
export async function getReviews(): Promise<ReviewRow[]> {
  try {
    const { data } = await db()
      .from('reviews')
      .select('id, author, text, rating, source, sort_order, active')
      .eq('active', true)
      .order('sort_order', { ascending: true });
    return (data as ReviewRow[]) ?? [];
  } catch {
    return [];
  }
}

/**
 * Build a PricingConfig from the DB (prices + discounts), keeping the static
 * names/icons from config/pricing.ts. Falls back to the static PRICING.
 */
export async function getPricingConfig(): Promise<PricingConfig> {
  try {
    const [services, settings] = await Promise.all([getServices(), getAppSettings()]);
    if (!services.length) return PRICING;

    const merged = { ...PRICING.services };
    for (const s of services) {
      const base = merged[s.id];
      if (base) {
        merged[s.id] = {
          ...base,
          pricePerDay: Number(s.price_per_day),
          minDays: s.min_days,
          minVisitMinutes: Number(s.min_visit_minutes) || base.minVisitMinutes,
        };
      }
    }

    return {
      ...PRICING,
      services: merged,
      discounts: {
        weekDiscount: settings.weekDiscount,
        secondPetDiscount: settings.secondPetDiscount,
      },
    };
  } catch {
    return PRICING;
  }
}

/**
 * Active seasonal periods that have not ended yet (Tbilisi date). Small table,
 * read whole. Empty array on error, so a DB hiccup prices at base rates
 * instead of failing the booking.
 */
export async function getPricePeriods(): Promise<PricePeriod[]> {
  try {
    const { data } = await db()
      .from('price_periods')
      .select('id, label, start_date, end_date, adjust_percent, service_id, active')
      .eq('active', true)
      .gte('end_date', todayInTbilisi())
      .order('start_date', { ascending: true });
    return ((data as PricePeriod[]) ?? []).map((p) => ({
      ...p,
      adjust_percent: Number(p.adjust_percent),
    }));
  } catch {
    return [];
  }
}
