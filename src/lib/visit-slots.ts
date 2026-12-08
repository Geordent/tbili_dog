// ============================================
// Home visits ("Присмотр у вас дома", service id `daycare`): the client
// picks visit times for each day, e.g. 08:00-10:00 and 18:00-21:00. Hours per
// day = sum of the visits, so gaps between visits are not paid.
// Same schedule for every day of the selected range. 30-minute grid.
// Pure functions, used by the form (display) and the API (authoritative).
// ============================================

export interface VisitSlot {
  start: string; // "HH:MM"
  end: string; // "HH:MM", may be "24:00"
}

export const SLOT_STEP_MIN = 30;
export const DAY_START_MIN = 6 * 60; // 06:00, earliest visit
export const DAY_END_MIN = 24 * 60; // 24:00, latest end
export const MAX_VISITS_PER_DAY = 2; // more visits do not pay off (travel)
export const MAX_HOURS_PER_DAY = 16;

export function toMinutes(t: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(t);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59 || (h === 24 && min !== 0)) return null;
  return h * 60 + min;
}

export function fromMinutes(n: number): string {
  return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
}

export type SlotsError = 'none' | 'format' | 'range' | 'order' | 'overlap' | 'tooMany' | 'tooLong';

/** Validate and normalize (sorted). */
export function validateSlots(slots: unknown): { ok: true; slots: VisitSlot[]; hours: number } | { ok: false; error: SlotsError } {
  if (!Array.isArray(slots) || slots.length === 0) return { ok: false, error: 'none' };
  if (slots.length > MAX_VISITS_PER_DAY) return { ok: false, error: 'tooMany' };
  const parsed: { s: number; e: number }[] = [];
  for (const raw of slots) {
    const r = raw as Partial<VisitSlot> | null;
    if (!r || typeof r.start !== 'string' || typeof r.end !== 'string') return { ok: false, error: 'format' };
    const s = toMinutes(r.start);
    const e = toMinutes(r.end);
    if (s === null || e === null || s % SLOT_STEP_MIN || e % SLOT_STEP_MIN) return { ok: false, error: 'format' };
    if (s < DAY_START_MIN || e > DAY_END_MIN) return { ok: false, error: 'range' };
    if (e <= s) return { ok: false, error: 'order' };
    parsed.push({ s, e });
  }
  parsed.sort((a, b) => a.s - b.s);
  for (let i = 1; i < parsed.length; i++) {
    if (parsed[i].s < parsed[i - 1].e) return { ok: false, error: 'overlap' };
  }
  const minutes = parsed.reduce((sum, p) => sum + (p.e - p.s), 0);
  if (minutes > MAX_HOURS_PER_DAY * 60) return { ok: false, error: 'tooLong' };
  return {
    ok: true,
    slots: parsed.map((p) => ({ start: fromMinutes(p.s), end: fromMinutes(p.e) })),
    hours: minutes / 60,
  };
}

/** "08:00-10:00, 18:00-21:00" */
export function formatSlots(slots: readonly VisitSlot[] | null | undefined): string {
  return (slots ?? []).map((s) => `${s.start}-${s.end}`).join(', ');
}

/** 2 -> "2", 2.5 -> "2,5" (ru) */
export function formatHours(hours: number, locale: 'ru' | 'en' | 'ka' = 'ru'): string {
  const s = Number.isInteger(hours) ? String(hours) : hours.toFixed(1);
  return locale === 'en' ? s : s.replace('.', ',');
}

export const SLOT_ERROR_TEXT: Record<SlotsError, string> = {
  none: 'Укажите время визитов',
  format: 'Время визита указано неверно',
  range: 'Визиты возможны с 06:00 до 24:00',
  order: 'Конец визита должен быть позже начала',
  overlap: 'Визиты не должны пересекаться',
  tooMany: `Не больше ${MAX_VISITS_PER_DAY} визитов в день`,
  tooLong: `Не больше ${MAX_HOURS_PER_DAY} часов в день`,
};

// ============================================
// Server-side check of an order (used by /api/bookings and /api/leads)
// ============================================

export type VisitPlan =
  | { ok: true; slots: VisitSlot[] | null; hoursPerDay: number | null }
  | { ok: false; error: string };

/**
 * - boarding ('hotel') and home visits ('daycare') cannot be in one order
 *   (the dog is either with us or at its home);
 * - home visits need valid visit times and at least `minHoursPerDay`.
 * Orders without home visits pass with no schedule.
 */
export function checkVisitPlan(
  services: readonly string[],
  rawSlots: unknown,
  minHoursPerDay: number
): VisitPlan {
  const visits = services.includes('daycare');
  if (visits && services.includes('hotel')) {
    return { ok: false, error: 'Передержку и присмотр у вас дома нельзя заказать вместе' };
  }
  if (!visits) return { ok: true, slots: null, hoursPerDay: null };
  const r = validateSlots(rawSlots);
  if (!r.ok) return { ok: false, error: SLOT_ERROR_TEXT[r.error] };
  if (r.hours < minHoursPerDay) {
    return { ok: false, error: `Минимальный заказ ${formatHours(minHoursPerDay)} ч в день` };
  }
  return { ok: true, slots: r.slots, hoursPerDay: r.hours };
}
