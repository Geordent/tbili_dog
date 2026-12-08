import { describe, it, expect } from 'vitest';
import { parseDraft, DRAFT_TTL_MS, type BookingDraft } from '@/lib/booking-draft';
import { safeReturnTo, bookingReturnPath } from '@/lib/return-to';

const NOW = Date.UTC(2031, 4, 1, 12, 0, 0);
const base: BookingDraft = {
  v: 1,
  savedAt: NOW - 60_000,
  fullName: 'Анна',
  phone: '+995 555 123 456',
  petName: 'Бим',
  petBreed: 'Сеттер',
  petAge: '3',
  serviceTypes: ['daycare'],
  paymentMethod: 'cash',
  notes: '',
  startDate: '2031-05-10',
  endDate: '2031-05-12',
  visitSlots: [{ start: '09:00', end: '11:00' }],
};
const raw = (o: Partial<BookingDraft> & Record<string, unknown> = {}) => JSON.stringify({ ...base, ...o });

describe('parseDraft', () => {
  it('returns a valid fresh draft unchanged', () => {
    expect(parseDraft(raw(), NOW)).toEqual(base);
  });

  it('drops missing, broken and expired drafts', () => {
    expect(parseDraft(null, NOW)).toBeNull();
    expect(parseDraft('{not json', NOW)).toBeNull();
    expect(parseDraft(raw({ v: 2 as unknown as 1 }), NOW)).toBeNull();
    expect(parseDraft(raw({ savedAt: NOW - DRAFT_TTL_MS - 1 }), NOW)).toBeNull();
    expect(parseDraft(raw({ savedAt: NOW + 10 * 60_000 }), NOW)).toBeNull();
  });

  it('needs valid dates in order and at least one known service', () => {
    expect(parseDraft(raw({ startDate: '10.05.2031' }), NOW)).toBeNull();
    expect(parseDraft(raw({ endDate: '2031-05-01' }), NOW)).toBeNull();
    expect(parseDraft(raw({ serviceTypes: ['spa'] as unknown as BookingDraft['serviceTypes'] }), NOW)).toBeNull();
    expect(parseDraft(raw({ serviceTypes: ['spa', 'hotel'] as unknown as BookingDraft['serviceTypes'] }), NOW)?.serviceTypes).toEqual(['hotel']);
  });

  it('cleans odd field values instead of trusting them', () => {
    const d = parseDraft(
      raw({
        fullName: 'x'.repeat(300),
        paymentMethod: 'bitcoin' as unknown as 'cash',
        visitSlots: [{ start: '9', end: '11:00' }, { start: '12:00', end: '14:00' }] as BookingDraft['visitSlots'],
        petAge: 42 as unknown as string,
      }),
      NOW
    );
    expect(d?.fullName.length).toBe(100);
    expect(d?.paymentMethod).toBe('cash');
    expect(d?.visitSlots).toEqual([{ start: '12:00', end: '14:00' }]);
    expect(d?.petAge).toBe('');
  });
});

describe('safeReturnTo', () => {
  it('allows internal paths only', () => {
    expect(safeReturnTo('/?resume=1')).toBe('/?resume=1');
    expect(safeReturnTo('/en?resume=1')).toBe('/en?resume=1');
    expect(safeReturnTo('/dashboard')).toBe('/dashboard');
    expect(safeReturnTo('//evil.com')).toBeNull();
    expect(safeReturnTo('https://evil.com')).toBeNull();
    expect(safeReturnTo('/\\evil.com')).toBeNull();
    expect(safeReturnTo('javascript:alert(1)')).toBeNull();
    expect(safeReturnTo('')).toBeNull();
    expect(safeReturnTo(null)).toBeNull();
  });

  it('bookingReturnPath keeps the locale page and adds the resume flag', () => {
    expect(bookingReturnPath('/')).toBe('/?resume=1');
    expect(bookingReturnPath('/ka')).toBe('/ka?resume=1');
    expect(bookingReturnPath('//evil.com')).toBe('/?resume=1');
  });
});
