// ============================================
// Price quote: one calculation for the booking form (display) and the API
// (authoritative). Pure, no I/O — safe on server and client.
// ============================================
// Rules
// - Each day of the stay (inclusive) costs the service's base price adjusted by
//   the seasonal period covering that day, if any: base * (100 + percent) / 100.
//   Negative percent = discount, positive = markup.
// - A period for a specific service beats a period for all services on the
//   same day (e.g. "New Year +30% for all, grooming +10%").
// - The week discount (>= 7 days) applies to the adjusted sum, as before.
// - Units: per day (boarding), per hour x hours per day (home visits), once
//   (grooming). See quoteService.
// - Rounded once, at the end. Without periods the result equals the old
//   calculateTotalPrice(), so existing prices do not change.
// - Already stored bookings are never re-priced: periods only affect new quotes.
// ============================================

import type { PriceUnit, PricingConfig, ServiceType } from '@/config/pricing';

export interface PricePeriod {
  id: string;
  label: string;
  start_date: string; // YYYY-MM-DD inclusive
  end_date: string; // YYYY-MM-DD inclusive
  adjust_percent: number; // e.g. -15, 30
  service_id: ServiceType | null; // null = all services
  active: boolean;
}

export interface AppliedPeriod {
  id: string;
  label: string;
  percent: number;
  days: number;
}

export interface ServiceQuote {
  service: ServiceType;
  days: number;
  unit: PriceUnit;
  /** Home visits only: paid hours per day. */
  hoursPerDay?: number;
  /** Sum of daily prices after seasonal adjustments, before the week discount. */
  base: number;
  /** Week discount amount (rounded). */
  discount: number;
  /** Final rounded amount. */
  total: number;
  /** Periods that touched this stay, with the number of days each covered. */
  periods: AppliedPeriod[];
}

const DAY_MS = 86_400_000;

function toUtc(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}

function isoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Period in effect for `service` on `day`, or null. Specific service wins over "all". */
export function periodFor(
  day: string,
  service: ServiceType,
  periods: readonly PricePeriod[]
): PricePeriod | null {
  let general: PricePeriod | null = null;
  for (const p of periods) {
    if (!p.active || day < p.start_date || day > p.end_date) continue;
    if (p.service_id === service) return p;
    if (p.service_id === null && !general) general = p;
  }
  return general;
}

export interface QuoteOptions {
  /** Home visits (unit "hour"): paid hours per day, from the visit times. */
  hoursPerDay?: number;
}

/**
 * Price of one service. The unit comes from the service:
 * - day  (boarding):    price × each day, seasonal % per day, week discount;
 * - hour (home visits): price × hours per day × each day, same seasonal %
 *   per day and week discount;
 * - once (grooming):    price once, seasonal % of the start day, no week
 *   discount (it used to be multiplied by the number of days by mistake).
 */
export function quoteService(
  service: ServiceType,
  startDate: string,
  endDate: string,
  config: PricingConfig,
  periods: readonly PricePeriod[] = [],
  opts: QuoteOptions = {}
): ServiceQuote {
  const unitPrice = config.services[service]?.pricePerDay ?? 0;
  const unit = config.services[service]?.unit ?? 'day';
  const hoursPerDay = unit === 'hour' ? Math.max(0, opts.hoursPerDay ?? 0) : 1;
  const start = toUtc(startDate);
  const end = toUtc(endDate);
  const days = Number.isFinite(start) && Number.isFinite(end) && end >= start
    ? Math.round((end - start) / DAY_MS) + 1
    : 0;

  let base = 0;
  const applied = new Map<string, AppliedPeriod>();
  const chargedDays = unit === 'once' ? Math.min(days, 1) : days;
  for (let i = 0; i < chargedDays; i++) {
    const day = isoDay(start + i * DAY_MS);
    const p = periodFor(day, service, periods);
    const percent = p ? p.adjust_percent : 0;
    base += (unitPrice * hoursPerDay * (100 + percent)) / 100;
    if (p) {
      const a = applied.get(p.id) ?? { id: p.id, label: p.label, percent, days: 0 };
      a.days += 1;
      applied.set(p.id, a);
    }
  }

  const discount = unit !== 'once' && days >= 7 ? base * (config.discounts.weekDiscount / 100) : 0;
  return {
    service,
    days,
    unit,
    hoursPerDay: unit === 'hour' ? hoursPerDay : undefined,
    base: Math.round(base),
    discount: Math.round(discount),
    total: Math.max(0, Math.round(base - discount)),
    periods: [...applied.values()],
  };
}

/** Sum of several services for the same dates. */
export function quoteOrder(
  services: readonly ServiceType[],
  startDate: string,
  endDate: string,
  config: PricingConfig,
  periods: readonly PricePeriod[] = [],
  opts: QuoteOptions = {}
): { total: number; discount: number; quotes: ServiceQuote[] } {
  const quotes = services.map((s) => quoteService(s, startDate, endDate, config, periods, opts));
  return {
    total: quotes.reduce((sum, q) => sum + q.total, 0),
    discount: quotes.reduce((sum, q) => sum + q.discount, 0),
    quotes,
  };
}

// ============================================
// Admin input validation for a new period
// ============================================

export const PERIOD_PERCENT_MIN = -90;
export const PERIOD_PERCENT_MAX = 300;
export const PERIOD_MAX_DAYS = 366;

export interface PeriodInput {
  label: string;
  start_date: string;
  end_date: string;
  adjust_percent: number;
  service_id: ServiceType | null;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
function validIso(d: string): boolean {
  return ISO.test(d) && Number.isFinite(toUtc(d)) && isoDay(toUtc(d)) === d;
}
function ddmm(d: string): string {
  return `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
}

/**
 * Returns a human message (ru) when the input cannot be saved, else null.
 * Overlap is only forbidden inside the same scope (same service, or both "all"),
 * because then it would be ambiguous which percent applies. An "all services"
 * period may overlap a service-specific one: the specific one wins.
 */
export function validatePeriodInput(
  input: PeriodInput,
  existing: readonly PricePeriod[],
  today: string
): string | null {
  const label = input.label.trim();
  if (!label) return 'Укажите название периода';
  if (label.length > 60) return 'Название слишком длинное (максимум 60 символов)';
  if (!validIso(input.start_date) || !validIso(input.end_date)) return 'Укажите даты начала и конца';
  if (input.end_date < input.start_date) return 'Дата окончания раньше даты начала';
  if (input.end_date < today) return 'Период уже закончился, он ни на что не повлияет';
  const span = Math.round((toUtc(input.end_date) - toUtc(input.start_date)) / DAY_MS) + 1;
  if (span > PERIOD_MAX_DAYS) return `Слишком длинный период (максимум ${PERIOD_MAX_DAYS} дней)`;
  if (!Number.isInteger(input.adjust_percent)) return 'Процент должен быть целым числом';
  if (input.adjust_percent === 0) return 'Процент 0 ничего не меняет. Укажите, например, -10 или 25';
  if (input.adjust_percent < PERIOD_PERCENT_MIN || input.adjust_percent > PERIOD_PERCENT_MAX) {
    return `Процент от ${PERIOD_PERCENT_MIN} до +${PERIOD_PERCENT_MAX}`;
  }
  const clash = existing.find(
    (p) =>
      p.active &&
      p.service_id === input.service_id &&
      p.start_date <= input.end_date &&
      input.start_date <= p.end_date
  );
  if (clash) {
    return `Пересекается с периодом «${clash.label}» (${ddmm(clash.start_date)} – ${ddmm(clash.end_date)}). Измените даты или удалите тот период.`;
  }
  return null;
}
