import { describe, it, expect } from 'vitest';
import { checkVisitPlan, formatHours, formatSlots, validateSlots } from '@/lib/visit-slots';

// Rules: 09:00-20:00, at most 2 visits, each >= 1 h, >= 2 h between visits.
describe('validateSlots', () => {
  it('morning + evening: hours are the sum, gap is free; sorted', () => {
    const r = validateSlots([
      { start: '17:00', end: '20:00' },
      { start: '09:00', end: '11:00' },
    ]);
    expect(r).toEqual({
      ok: true,
      slots: [
        { start: '09:00', end: '11:00' },
        { start: '17:00', end: '20:00' },
      ],
      hours: 5,
    });
  });

  it('one long visit and half hours', () => {
    expect(validateSlots([{ start: '09:00', end: '20:00' }])).toMatchObject({ ok: true, hours: 11 });
    expect(validateSlots([{ start: '12:30', end: '14:00' }])).toMatchObject({ ok: true, hours: 1.5 });
  });

  it('working hours 09:00-20:00', () => {
    expect(validateSlots([{ start: '08:00', end: '10:00' }])).toEqual({ ok: false, error: 'range' });
    expect(validateSlots([{ start: '19:00', end: '21:00' }])).toEqual({ ok: false, error: 'range' });
  });

  it('a visit is at least 1 hour (half an hour alone is not allowed)', () => {
    expect(validateSlots([{ start: '10:00', end: '10:30' }])).toEqual({ ok: false, error: 'short' });
    expect(validateSlots([{ start: '10:00', end: '11:00' }]).ok).toBe(true);
  });

  it('at least 2 hours between visits', () => {
    expect(
      validateSlots([
        { start: '09:00', end: '10:00' },
        { start: '11:30', end: '12:30' },
      ])
    ).toEqual({ ok: false, error: 'gap' });
    expect(
      validateSlots([
        { start: '09:00', end: '10:00' },
        { start: '12:00', end: '13:00' },
      ]).ok
    ).toBe(true);
  });

  it('at most 2 visits a day', () => {
    expect(
      validateSlots([
        { start: '09:00', end: '10:00' },
        { start: '12:00', end: '13:00' },
        { start: '15:00', end: '16:00' },
      ])
    ).toEqual({ ok: false, error: 'tooMany' });
  });

  it('rejects bad input', () => {
    expect(validateSlots([])).toEqual({ ok: false, error: 'none' });
    expect(validateSlots(null)).toEqual({ ok: false, error: 'none' });
    expect(validateSlots([{ start: '09:15', end: '11:00' }])).toEqual({ ok: false, error: 'format' });
    expect(validateSlots([{ start: '11:00', end: '10:00' }])).toEqual({ ok: false, error: 'order' });
    expect(
      validateSlots([
        { start: '09:00', end: '12:00' },
        { start: '11:00', end: '13:00' },
      ])
    ).toEqual({ ok: false, error: 'overlap' });
  });
});

describe('formatting', () => {
  it('formats slots and hours', () => {
    expect(formatSlots([{ start: '09:00', end: '11:00' }, { start: '17:00', end: '20:00' }])).toBe('09:00-11:00, 17:00-20:00');
    expect(formatHours(2)).toBe('2');
    expect(formatHours(2.5)).toBe('2,5');
    expect(formatHours(2.5, 'en')).toBe('2.5');
  });
});

describe('checkVisitPlan', () => {
  const slots = [{ start: '09:00', end: '11:00' }, { start: '17:00', end: '20:00' }];
  it('boarding only: no schedule needed', () => {
    expect(checkVisitPlan(['hotel'], undefined, 2)).toEqual({ ok: true, slots: null, hoursPerDay: null });
    expect(checkVisitPlan(['hotel', 'grooming'], undefined, 2).ok).toBe(true);
  });
  it('home visits: valid schedule and hours', () => {
    const r = checkVisitPlan(['daycare'], slots, 2);
    expect(r.ok && r.hoursPerDay).toBe(5);
    expect(checkVisitPlan(['daycare', 'grooming'], slots, 2).ok).toBe(true);
  });
  it('refuses boarding + visits, missing times and too few hours per day', () => {
    expect(checkVisitPlan(['hotel', 'daycare'], slots, 2)).toEqual({
      ok: false,
      error: 'Передержку и присмотр у вас дома нельзя заказать вместе',
    });
    expect(checkVisitPlan(['daycare'], [], 2)).toEqual({ ok: false, error: 'Укажите время визитов' });
    expect(checkVisitPlan(['daycare'], [{ start: '09:00', end: '10:30' }], 2)).toEqual({
      ok: false,
      error: 'Минимальный заказ 2 ч в день',
    });
  });
});

describe('minimum visit length from /admin', () => {
  it('validateSlots honours the setting', () => {
    expect(validateSlots([{ start: '10:00', end: '11:00' }], 90)).toEqual({ ok: false, error: 'short' });
    expect(validateSlots([{ start: '10:00', end: '11:30' }], 90).ok).toBe(true);
    expect(validateSlots([{ start: '10:00', end: '10:30' }], 30).ok).toBe(true);
  });
  it('checkVisitPlan says the configured minimum', () => {
    expect(checkVisitPlan(['daycare'], [{ start: '10:00', end: '11:00' }], 1, 90)).toEqual({
      ok: false,
      error: 'Визит не может быть короче 1,5 ч',
    });
  });
});
