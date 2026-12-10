// ============================================
// After a booking is confirmed: which of its days are now full, and which
// pending requests are still waiting on those days. Requests do not hold a
// place (migration 024), so they are not cancelled automatically; the admin
// gets a hint to reject them or agree other dates.
// ============================================

import { addDays, format, parseISO } from 'date-fns';
import type { SupabaseClient } from '@supabase/supabase-js';
import { callTelegram } from '@/lib/bot-token';

export interface RangeRow {
  id: string;
  pet_id: string;
  start_date: string;
  end_date: string;
}

export interface WaitingRequest extends RangeRow {
  clientName: string | null;
}

function eachDay(start: string, end: string): string[] {
  const out: string[] = [];
  let d = parseISO(start);
  const last = parseISO(end);
  for (let i = 0; d <= last && i < 400; i++) {
    out.push(format(d, 'yyyy-MM-dd'));
    d = addDays(d, 1);
  }
  return out;
}

/**
 * Days of `range` where distinct confirmed dogs >= capacity, and the pending
 * requests that touch at least one of those days. Pure, unit-tested.
 */
export function fullDaysAndWaiting<P extends RangeRow>(
  range: { start: string; end: string },
  confirmed: RangeRow[],
  pending: P[],
  capacity: number
): { fullDays: string[]; waiting: P[] } {
  const pets = new Map<string, Set<string>>();
  for (const b of confirmed) {
    for (const day of eachDay(b.start_date, b.end_date)) {
      if (day < range.start || day > range.end) continue;
      if (!pets.has(day)) pets.set(day, new Set());
      pets.get(day)!.add(b.pet_id);
    }
  }
  const fullDays = eachDay(range.start, range.end).filter((d) => (pets.get(d)?.size ?? 0) >= capacity);
  const full = new Set(fullDays);
  // Capacity counts distinct dogs: a request for a dog already confirmed on
  // that day takes no extra place, so it is not blocked.
  const waiting = pending.filter((p) =>
    eachDay(p.start_date, p.end_date).some((d) => full.has(d) && !pets.get(d)!.has(p.pet_id))
  );
  return { fullDays, waiting };
}

function fmt(d: string): string {
  try {
    return format(parseISO(d), 'dd.MM');
  } catch {
    return d;
  }
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** "10.05, 11.05, 12.05" -> "10.05-12.05" for consecutive runs. */
export function compactDays(days: string[]): string {
  const parts: string[] = [];
  let i = 0;
  while (i < days.length) {
    let j = i;
    while (j + 1 < days.length && format(addDays(parseISO(days[j]), 1), 'yyyy-MM-dd') === days[j + 1]) j++;
    parts.push(i === j ? fmt(days[i]) : `${fmt(days[i])}-${fmt(days[j])}`);
    i = j + 1;
  }
  return parts.join(', ');
}

/** Only boarding takes a place (migration 026): home visits / grooming do not. */
export function takesPlace(b: { service_type?: string | null; service_types?: unknown }): boolean {
  return b.service_type === 'hotel' || (Array.isArray(b.service_types) && b.service_types.includes('hotel'));
}

/** A home visit ("Присмотр у вас дома", migration 026) with a visit schedule. */
export function isHomeVisit(b: { service_type?: string | null; service_types?: unknown; visit_slots?: unknown }): boolean {
  const daycare = b.service_type === 'daycare' || (Array.isArray(b.service_types) && b.service_types.includes('daycare'));
  return daycare && !takesPlace(b) && Array.isArray(b.visit_slots) && b.visit_slots.length > 0;
}

/**
 * Home-visit requests that wait on the days of a just-confirmed home visit
 * (migration 027: one confirmed home visit per day, so they cannot be
 * confirmed any more). Returns the waiting requests and the shared days.
 */
export function homeVisitsWaiting<P extends RangeRow>(confirmed: { id: string; start_date: string; end_date: string }, pending: P[]): { days: string[]; waiting: P[] } {
  const own = new Set(eachDay(confirmed.start_date, confirmed.end_date));
  const days = new Set<string>();
  const waiting: P[] = [];
  for (const p of pending) {
    if (p.id === confirmed.id) continue;
    const shared = eachDay(p.start_date, p.end_date).filter((d) => own.has(d));
    if (shared.length === 0) continue;
    shared.forEach((d) => days.add(d));
    waiting.push(p);
  }
  return { days: [...days].sort(), waiting };
}

async function reportWaitingHomeVisits(
  db: SupabaseClient,
  booking: { id: string; start_date: string; end_date: string }
): Promise<number> {
  const { data: pending } = await db
    .from('bookings')
    .select('id, pet_id, start_date, end_date, service_type, service_types, visit_slots, profiles:user_id (full_name)')
    .eq('status', 'pending')
    .lte('start_date', booking.end_date)
    .gte('end_date', booking.start_date);
  const rows = (pending ?? []).filter(isHomeVisit).map((p) => ({
    id: p.id as string,
    pet_id: p.pet_id as string,
    start_date: p.start_date as string,
    end_date: p.end_date as string,
    clientName: ((p.profiles as unknown as { full_name?: string } | null)?.full_name ?? null) || null,
  }));
  const { days, waiting } = homeVisitsWaiting(booking, rows);
  if (waiting.length === 0) return 0;

  const lines = waiting
    .slice(0, 10)
    .map((w) => `• #${w.id.slice(0, 8).toUpperCase()} ${escapeHtml(w.clientName || 'клиент')}, ${fmt(w.start_date)}-${fmt(w.end_date)}`);
  if (waiting.length > 10) lines.push(`• …и ещё ${waiting.length - 10}`);
  const text =
    `🏠 <b>Присмотр на ${compactDays(days)} подтверждён.</b>\n\n` +
    `На эти дни ещё ждут ответа заявки на присмотр (${waiting.length}):\n${lines.join('\n')}\n\n` +
    `Подтвердить их уже нельзя. Отклоните с причиной «Нет мест» или согласуйте с клиентами другие дни.`;

  const chatId = process.env.TELEGRAM_ADMIN_GROUP_ID || process.env.TELEGRAM_ADMIN_CHAT_ID;
  if (chatId) {
    const res = await callTelegram('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML' });
    if (!res.ok) console.error('[HOME-VISITS] admin hint failed:', res.description);
  }
  return waiting.length;
}

/** Days in [start, end] that are already full with confirmed bookings (or [] on error). */
export async function fullDaysOf(db: SupabaseClient, start: string, end: string): Promise<string[]> {
  try {
    const { data: settings } = await db.from('app_settings').select('max_capacity').eq('id', 1).maybeSingle();
    const capacity = Number(settings?.max_capacity) || 3;
    const { data: confirmed } = await db
      .from('bookings')
      .select('id, pet_id, start_date, end_date, service_type, service_types')
      .eq('status', 'confirmed')
      .lte('start_date', end)
      .gte('end_date', start);
    const boarding = (confirmed ?? []).filter(takesPlace) as RangeRow[];
    return fullDaysAndWaiting({ start, end }, boarding, [], capacity).fullDays;
  } catch {
    return [];
  }
}

/** Days in [start, end] closed by an admin (blocked_dates), or [] on error. */
export async function closedDaysOf(db: SupabaseClient, start: string, end: string): Promise<string[]> {
  try {
    const { data } = await db
      .from('blocked_dates')
      .select('start_date, end_date')
      .lte('start_date', end)
      .gte('end_date', start);
    const set = new Set<string>();
    for (const r of data ?? []) {
      for (const d of eachDay(r.start_date as string, r.end_date as string)) {
        if (d >= start && d <= end) set.add(d);
      }
    }
    return [...set].sort();
  } catch {
    return [];
  }
}

/**
 * For a just-confirmed booking: if some of its days are now full and requests
 * are still waiting on them, tell the admins in Telegram. Best-effort, never
 * throws. Returns the number of waiting requests (0 when none / on error).
 */
export async function reportWaitingOnFullDays(db: SupabaseClient, bookingId: string): Promise<number> {
  try {
    const { data: booking } = await db
      .from('bookings')
      .select('id, status, start_date, end_date, service_type, service_types, visit_slots')
      .eq('id', bookingId)
      .single();
    if (booking && booking.status === 'confirmed' && isHomeVisit(booking)) {
      return await reportWaitingHomeVisits(db, booking as { id: string; start_date: string; end_date: string });
    }
    // Only a confirmed boarding booking can fill days.
    if (!booking || booking.status !== 'confirmed' || !takesPlace(booking)) return 0;

    const { data: settings } = await db.from('app_settings').select('max_capacity').eq('id', 1).maybeSingle();
    const capacity = Number(settings?.max_capacity) || 3;

    const overlap = (status: string) =>
      db
        .from('bookings')
        .select('id, pet_id, start_date, end_date, service_type, service_types, profiles:user_id (full_name)')
        .eq('status', status)
        .lte('start_date', booking.end_date)
        .gte('end_date', booking.start_date);
    const [{ data: confirmed }, { data: pending }] = await Promise.all([overlap('confirmed'), overlap('pending')]);

    // Waiting boarding requests only: home visits are not blocked by full days.
    const pendingRows: WaitingRequest[] = (pending ?? []).filter(takesPlace).map((p) => ({
      id: p.id as string,
      pet_id: p.pet_id as string,
      start_date: p.start_date as string,
      end_date: p.end_date as string,
      clientName: ((p.profiles as unknown as { full_name?: string } | null)?.full_name ?? null) || null,
    }));
    const { fullDays, waiting } = fullDaysAndWaiting(
      { start: booking.start_date as string, end: booking.end_date as string },
      (confirmed ?? []).filter(takesPlace) as RangeRow[],
      pendingRows,
      capacity
    );
    if (fullDays.length === 0 || waiting.length === 0) return 0;

    const lines = waiting
      .slice(0, 10)
      .map(
        (w) =>
          `• #${w.id.slice(0, 8).toUpperCase()} ${escapeHtml(w.clientName || 'клиент')}, ${fmt(w.start_date)}-${fmt(w.end_date)}`
      );
    if (waiting.length > 10) lines.push(`• …и ещё ${waiting.length - 10}`);
    const text =
      `📅 <b>Мест больше нет:</b> ${compactDays(fullDays)}\n\n` +
      `На эти дни ещё ждут ответа заявки (${waiting.length}):\n${lines.join('\n')}\n\n` +
      `Подтвердить их уже нельзя. Отклоните или согласуйте с клиентами другие даты.`;

    const chatId = process.env.TELEGRAM_ADMIN_GROUP_ID || process.env.TELEGRAM_ADMIN_CHAT_ID;
    if (chatId) {
      const res = await callTelegram('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML' });
      if (!res.ok) console.error('[FULL-DAYS] admin hint failed:', res.description);
    }
    return waiting.length;
  } catch (e) {
    console.error('[FULL-DAYS] report failed:', e);
    return 0;
  }
}

/**
 * Early check of a new request before it is saved (/api/bookings), so the
 * client gets a clear message. The booking trigger in the DB still decides.
 * - Boarding: boarding capacity and closed days (check_booking_availability).
 * - Home visits / grooming take no place (migration 026): only days closed
 *   by an admin. They must never be refused because boarding filled the day.
 * - Home visits (`visitSlots`): a day that already has a CONFIRMED home
 *   visit is taken for other home visits (migration 027).
 * Fails open on a DB error (the trigger still guards capacity).
 */
export async function precheckAvailability(
  db: SupabaseClient,
  services: readonly string[],
  start: string,
  end: string,
  visitSlots: readonly { start: string; end: string }[] | null = null
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (takesPlace({ service_types: [...services] })) {
    const { data, error } = await db.rpc('check_booking_availability', {
      p_start_date: start,
      p_end_date: end,
      p_user_id: null,
    });
    if (error) {
      console.error('Availability check failed:', error);
      return { ok: true };
    }
    const check = Array.isArray(data) ? data[0] : null;
    if (check && !check.can_book) return { ok: false, error: check.reason || 'Selected dates are not available' };
    return { ok: true };
  }
  const closed = await closedDaysOf(db, start, end);
  if (closed.length > 0) return { ok: false, error: `На дату ${closed[0]} приём закрыт` };
  // Home visits: one confirmed home visit per day (migration 027).
  if (visitSlots && visitSlots.length > 0) {
    const { data, error } = await db.rpc('home_visit_conflict', {
      p_start_date: start,
      p_end_date: end,
      p_slots: visitSlots,
      p_exclude_booking_id: null,
    });
    if (error) {
      console.error('Home visit check failed:', error);
      return { ok: true };
    }
    if (typeof data === 'string' && data) return { ok: false, error: data };
  }
  return { ok: true };
}
