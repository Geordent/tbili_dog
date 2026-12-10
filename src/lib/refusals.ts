// ============================================
// Statistics of requests the site refused (migration 028).
// Owner's request 2026-12-10: how many clients were turned away because
// boarding was full, the sitter was already taken (027) or the day was closed.
//
// logRefusal() is called by /api/bookings and /api/leads at the moment of a
// refusal. Best-effort: it never throws and never delays the answer much.
// summarizeRefusals() builds the /admin/stats report (pure, tested).
// ============================================

import { createHmac } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

export type RefusalReason = 'no_spots' | 'visit_taken' | 'closed';
export type RefusalService = 'hotel' | 'daycare' | 'grooming';

export const REFUSAL_LABELS: Record<RefusalReason, string> = {
  no_spots: 'Нет мест на передержке',
  visit_taken: 'Присмотр уже занят',
  closed: 'День закрыт',
};

export const SERVICE_LABELS: Record<RefusalService, string> = {
  hotel: 'Передержка',
  daycare: 'Присмотр у вас дома',
  grooming: 'Груминг',
};

/** Reason of a refusal from its text (precheck or DB trigger), or null if it is not about places. */
export function refusalReasonOf(message: string | null | undefined): RefusalReason | null {
  const m = (message ?? '').toLowerCase();
  if (!m) return null;
  if (m.includes('ситтер')) return 'visit_taken';
  if (m.includes('закрыт')) return 'closed';
  if (m.includes('заняты') || m.includes('нет свободных мест')) return 'no_spots';
  return null;
}

/** The service a refused order is counted under: boarding first, then home visits. */
export function mainService(services: readonly string[]): RefusalService {
  if (services.includes('hotel')) return 'hotel';
  if (services.includes('daycare')) return 'daycare';
  return 'grooming';
}

/** Salted hash of the phone: counts distinct people, the phone itself is never stored. */
export function clientKey(phone: string | null | undefined): string | null {
  const all = (phone ?? '').replace(/\D/g, '');
  if (all.length < 6) return null;
  const digits = all.slice(0, 32); // same normalisation as the form limits (form-guard.ts)
  const salt = process.env.SUPABASE_SERVICE_ROLE_KEY || 'tbilidog';
  return createHmac('sha256', `refusal:${salt}`).update(digits).digest('hex').slice(0, 32);
}

export async function logRefusal(
  db: SupabaseClient,
  r: {
    message: string | null | undefined;
    services: readonly string[];
    start: string;
    end: string;
    source: 'site' | 'lead';
    phone?: string | null;
  }
): Promise<void> {
  const reason = refusalReasonOf(r.message);
  if (!reason) return;
  try {
    const { error } = await db.from('booking_refusals').insert({
      reason,
      service: mainService(r.services),
      start_date: r.start,
      end_date: r.end,
      source: r.source,
      client_key: clientKey(r.phone),
    });
    if (error) console.error('[REFUSALS] log failed:', error.message);
  } catch (e) {
    console.error('[REFUSALS] log failed:', e);
  }
}

// ============================================
// Report
// ============================================

export interface RefusalRow {
  created_at: string;
  reason: RefusalReason;
  service: RefusalService;
  start_date: string;
  end_date: string;
  client_key: string | null;
}

export interface MonthStats {
  month: string; // "2026-12", by the day of the refusal (Tbilisi time)
  total: number;
  people: number;
  byReason: Record<RefusalReason, number>;
}

export interface RefusalSummary {
  months: MonthStats[]; // newest first
  total: number;
  people: number;
  /** Requested days that were refused most often (demand that was lost). */
  topDays: { day: string; count: number }[];
}

const tbilisiMonth = (iso: string) =>
  new Date(Date.parse(iso) + 4 * 3600_000).toISOString().slice(0, 7); // Asia/Tbilisi is UTC+4, no DST

function eachDay(start: string, end: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${start}T00:00:00Z`), e = Date.parse(`${end}T00:00:00Z`); t <= e && out.length < 400; t += 86_400_000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

/**
 * A person who tries again within the same hour for the same days and reason
 * is one refusal, not several (double taps, retries).
 */
function dedupe(rows: RefusalRow[]): RefusalRow[] {
  const seen = new Map<string, number>();
  const out: RefusalRow[] = [];
  for (const r of [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    if (!r.client_key) {
      out.push(r);
      continue;
    }
    const key = `${r.client_key}|${r.reason}|${r.start_date}|${r.end_date}`;
    const t = Date.parse(r.created_at);
    const last = seen.get(key);
    seen.set(key, t);
    if (last !== undefined && t - last < 3600_000) continue;
    out.push(r);
  }
  return out;
}

/** Start of the report window: one year back. */
export function refusalsSince(now: number = Date.now()): string {
  return new Date(now - 365 * 86_400_000).toISOString();
}

export function summarizeRefusals(raw: RefusalRow[], topN = 10): RefusalSummary {
  const rows = dedupe(raw);
  const months = new Map<string, { rows: RefusalRow[] }>();
  for (const r of rows) {
    const m = tbilisiMonth(r.created_at);
    if (!months.has(m)) months.set(m, { rows: [] });
    months.get(m)!.rows.push(r);
  }
  const people = (list: RefusalRow[]) => {
    const keys = new Set<string>();
    let anonymous = 0;
    for (const r of list) {
      if (r.client_key) keys.add(r.client_key);
      else anonymous++;
    }
    return keys.size + anonymous;
  };
  const monthStats: MonthStats[] = [...months.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([month, { rows: list }]) => ({
      month,
      total: list.length,
      people: people(list),
      byReason: {
        no_spots: list.filter((r) => r.reason === 'no_spots').length,
        visit_taken: list.filter((r) => r.reason === 'visit_taken').length,
        closed: list.filter((r) => r.reason === 'closed').length,
      },
    }));

  const days = new Map<string, number>();
  for (const r of rows) for (const d of eachDay(r.start_date, r.end_date)) days.set(d, (days.get(d) ?? 0) + 1);
  const topDays = [...days.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, topN)
    .map(([day, count]) => ({ day, count }));

  return { months: monthStats, total: rows.length, people: people(rows), topDays };
}
