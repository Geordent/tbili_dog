import { describe, it, expect } from 'vitest';
import { checkVisitPlan, formatHours, formatSlots, validateSlots } from '@/lib/visit-slots';

describe('validateSlots', () => {
  it('sums visits with a gap and sorts them', () => {
    const r = validateSlots([
      { start: '18:00', end: '21:00' },
      { start: '08:00', end: '10:00' },
    ]);
    expect(r).toEqual({
      ok: true,
      slots: [
        { start: '08:00', end: '10:00' },
        { start: '18:00', end: '21:00' },
      ],
      hours: 5,
    });
  });

  it('half hours and a visit ending at midnight', () => {
    const r = validateSlots([{ start: '22:30', end: '24:00' }]);
    expect(r.ok && r.hours).toBe(1.5);
  });

  it('rejects bad input', () => {
    expect(validateSlots([])).toEqual({ ok: false, error: 'none' });
    expect(validateSlots(null)).toEqual({ ok: false, error: 'none' });
    expect(validateSlots([{ start: '08:15', end: '10:00' }])).toEqual({ ok: false, error: 'format' });
    expect(validateSlots([{ start: '05:00', end: '07:00' }])).toEqual({ ok: false, error: 'range' });
    expect(validateSlots([{ start: '10:00', end: '09:00' }])).toEqual({ ok: false, error: 'order' });
    expect(
      validateSlots([
        { start: '08:00', end: '10:00' },
        { start: '09:30', end: '11:00' },
      ])
    ).toEqual({ ok: false, error: 'overlap' });
    expect(validateSlots(Array.from({ length: 5 }, (_, i) => ({ start: `${10 + i * 2}:00`, end: `${11 + i * 2}:00` })))).toEqual({
      ok: false,
      error: 'tooMany',
    });
    expect(validateSlots([{ start: '06:00', end: '24:00' }])).toEqual({ ok: false, error: 'tooLong' });
  });

  it('at most 2 visits a day (travel does not pay off)', () => {
    expect(
      validateSlots([
        { start: '08:00', end: '09:00' },
        { start: '13:00', end: '14:00' },
        { start: '19:00', end: '20:00' },
      ])
    ).toEqual({ ok: false, error: 'tooMany' });
  });

  it('touching visits are fine (no overlap)', () => {
    const r = validateSlots([
      { start: '08:00', end: '09:00' },
      { start: '09:00', end: '10:00' },
    ]);
    expect(r.ok && r.hours).toBe(2);
  });
});

describe('formatting', () => {
  it('formats slots and hours', () => {
    expect(formatSlots([{ start: '08:00', end: '10:00' }, { start: '18:00', end: '21:00' }])).toBe('08:00-10:00, 18:00-21:00');
    expect(formatHours(2)).toBe('2');
    expect(formatHours(2.5)).toBe('2,5');
    expect(formatHours(2.5, 'en')).toBe('2.5');
  });
});


describe('checkVisitPlan', () => {
  const slots = [{ start: '08:00', end: '10:00' }, { start: '18:00', end: '21:00' }];
  it('boarding only: no schedule needed', () => {
    expect(checkVisitPlan(['hotel'], undefined, 2)).toEqual({ ok: true, slots: null, hoursPerDay: null });
    expect(checkVisitPlan(['hotel', 'grooming'], undefined, 2).ok).toBe(true);
  });
  it('home visits: valid schedule and hours', () => {
    const r = checkVisitPlan(['daycare'], slots, 2);
    expect(r.ok && r.hoursPerDay).toBe(5);
    expect(checkVisitPlan(['daycare', 'grooming'], slots, 2).ok).toBe(true);
  });
  it('refuses boarding + visits, missing times and too few hours', () => {
    expect(checkVisitPlan(['hotel', 'daycare'], slots, 2)).toEqual({
      ok: false,
      error: 'Передержку и присмотр у вас дома нельзя заказать вместе',
    });
    expect(checkVisitPlan(['daycare'], [], 2)).toEqual({ ok: false, error: 'Укажите время визитов' });
    expect(checkVisitPlan(['daycare'], [{ start: '08:00', end: '09:00' }], 2)).toEqual({
      ok: false,
      error: 'Минимальный заказ 2 ч в день',
    });
  });
});
