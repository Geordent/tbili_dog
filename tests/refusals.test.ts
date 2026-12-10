import { describe, it, expect } from 'vitest';
import { mainService, refusalReasonOf, summarizeRefusals, clientKey, type RefusalRow } from '@/lib/refusals';

const row = (created_at: string, reason: RefusalRow['reason'], client_key: string | null, start = '2031-05-10', end = start): RefusalRow => ({
  created_at,
  reason,
  service: reason === 'visit_taken' ? 'daycare' : 'hotel',
  start_date: start,
  end_date: end,
  client_key,
});

describe('refusalReasonOf', () => {
  it('maps the texts of the early check and the DB trigger', () => {
    expect(refusalReasonOf('На дату 2031-05-10 все места заняты')).toBe('no_spots');
    expect(refusalReasonOf('Booking not available: На дату 2031-05-10 все места заняты')).toBe('no_spots');
    expect(refusalReasonOf('На дату 2031-05-10 ситтер уже занят у другого клиента. Выберите другой день')).toBe('visit_taken');
    expect(refusalReasonOf('На дату 2031-05-10 приём закрыт')).toBe('closed');
  });
  it('ignores refusals that are not about places', () => {
    expect(refusalReasonOf('Вы уже забронировали максимум (2) питомцев на 2031-05-10')).toBeNull();
    expect(refusalReasonOf('Некорректный диапазон дат')).toBeNull();
    expect(refusalReasonOf(undefined)).toBeNull();
  });
});

describe('mainService', () => {
  it('boarding first, then home visits, then grooming', () => {
    expect(mainService(['grooming', 'hotel'])).toBe('hotel');
    expect(mainService(['daycare', 'grooming'])).toBe('daycare');
    expect(mainService(['grooming'])).toBe('grooming');
  });
});

describe('clientKey', () => {
  it('same phone in any format gives the same key; the phone is not in it', () => {
    const a = clientKey('+995 555 12-34-56');
    expect(a).toBe(clientKey('995555123456'));
    expect(a).not.toContain('555');
    expect(clientKey('')).toBeNull();
  });
});

describe('summarizeRefusals', () => {
  it('counts by month (Tbilisi time), by reason and distinct people', () => {
    const s = summarizeRefusals([
      row('2031-04-30T21:00:00Z', 'no_spots', 'a'), // 01:00 on May 1st in Tbilisi
      row('2031-05-02T10:00:00Z', 'visit_taken', 'b'),
      row('2031-05-03T10:00:00Z', 'closed', 'a', '2031-05-20'),
      row('2031-04-10T10:00:00Z', 'no_spots', null),
    ]);
    expect(s.total).toBe(4);
    expect(s.people).toBe(3); // a, b and one without a phone
    expect(s.months.map((m) => m.month)).toEqual(['2031-05', '2031-04']);
    expect(s.months[0]).toMatchObject({ total: 3, people: 2, byReason: { no_spots: 1, visit_taken: 1, closed: 1 } });
  });

  it('a retry by the same person within an hour is one refusal; later it counts again', () => {
    const s = summarizeRefusals([
      row('2031-05-02T10:00:00Z', 'no_spots', 'a'),
      row('2031-05-02T10:01:00Z', 'no_spots', 'a'),
      row('2031-05-02T10:30:00Z', 'no_spots', 'a'),
      row('2031-05-02T10:05:00Z', 'no_spots', 'a', '2031-05-11'), // other days
      row('2031-05-02T12:00:00Z', 'no_spots', 'a'),
    ]);
    expect(s.total).toBe(3);
    expect(s.people).toBe(1);
  });

  it('the most refused days, most first', () => {
    const s = summarizeRefusals([
      row('2031-05-01T10:00:00Z', 'no_spots', 'a', '2031-12-30', '2032-01-01'),
      row('2031-05-01T11:00:00Z', 'no_spots', 'b', '2031-12-31', '2031-12-31'),
      row('2031-05-01T12:00:00Z', 'visit_taken', 'c', '2031-12-31', '2031-12-31'),
    ], 2);
    expect(s.topDays).toEqual([
      { day: '2031-12-31', count: 3 },
      { day: '2031-12-30', count: 1 },
    ]);
  });
});
