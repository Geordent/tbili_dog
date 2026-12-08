// ============================================
// Booking draft: a guest fills the booking form, presses "Забронировать" and
// is asked to sign in or register. The filled form is kept in this browser
// (localStorage) so that after login, registration or the Google redirect the
// form comes back filled and the person only has to press the button again.
//
// Holds name, phone and pet for at most DRAFT_TTL_MS and is removed as soon
// as it is restored. Every storage access is wrapped: private windows and
// blocked storage simply mean "no draft".
// ============================================

export const DRAFT_KEY = 'tbilidog:booking-draft';
export const DRAFT_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

const SERVICE_IDS = ['hotel', 'daycare', 'grooming'] as const;
type ServiceId = (typeof SERVICE_IDS)[number];

export interface BookingDraft {
  v: 1;
  savedAt: number;
  fullName: string;
  phone: string;
  petName: string;
  petBreed: string;
  petAge: string;
  serviceTypes: ServiceId[];
  paymentMethod: 'cash' | 'online';
  notes: string;
  startDate: string; // yyyy-MM-dd
  endDate: string;
  visitSlots: { start: string; end: string }[];
}

export type DraftInput = Omit<BookingDraft, 'v' | 'savedAt'>;

const str = (x: unknown, max: number) => (typeof x === 'string' ? x.slice(0, max) : '');
const isDate = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x);
const isTime = (x: unknown): x is string => typeof x === 'string' && /^\d{2}:\d{2}$/.test(x);

/** Parse and check a stored draft; null if missing, broken or older than the TTL. */
export function parseDraft(raw: string | null, now: number = Date.now()): BookingDraft | null {
  if (!raw) return null;
  let d: Record<string, unknown>;
  try {
    d = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!d || typeof d !== 'object' || d.v !== 1) return null;
  const savedAt = Number(d.savedAt);
  if (!Number.isFinite(savedAt) || now - savedAt > DRAFT_TTL_MS || savedAt - now > 60_000) return null;
  if (!isDate(d.startDate) || !isDate(d.endDate) || d.endDate < d.startDate) return null;

  const serviceTypes = (Array.isArray(d.serviceTypes) ? d.serviceTypes : []).filter(
    (s): s is ServiceId => (SERVICE_IDS as readonly unknown[]).includes(s)
  );
  if (serviceTypes.length === 0) return null;

  const visitSlots = (Array.isArray(d.visitSlots) ? d.visitSlots : [])
    .filter((s): s is { start: string; end: string } => !!s && isTime(s.start) && isTime(s.end))
    .slice(0, 8)
    .map((s) => ({ start: s.start, end: s.end }));

  return {
    v: 1,
    savedAt,
    fullName: str(d.fullName, 100),
    phone: str(d.phone, 30),
    petName: str(d.petName, 50),
    petBreed: str(d.petBreed, 50),
    petAge: str(d.petAge, 3),
    serviceTypes,
    paymentMethod: d.paymentMethod === 'online' ? 'online' : 'cash',
    notes: str(d.notes, 500),
    startDate: d.startDate,
    endDate: d.endDate,
    visitSlots,
  };
}

export function saveDraft(input: DraftInput, now: number = Date.now()): boolean {
  try {
    const draft: BookingDraft = { v: 1, savedAt: now, ...input };
    window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function loadDraft(now: number = Date.now()): BookingDraft | null {
  try {
    const d = parseDraft(window.localStorage.getItem(DRAFT_KEY), now);
    if (!d) window.localStorage.removeItem(DRAFT_KEY); // drop stale or broken
    return d;
  } catch {
    return null;
  }
}

export function clearDraft(): void {
  try {
    window.localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* storage blocked: nothing to clear */
  }
}
