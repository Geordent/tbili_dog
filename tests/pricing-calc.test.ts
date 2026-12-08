import { describe, it, expect } from 'vitest';
import { PRICING, calculateTotalPrice } from '@/config/pricing';
import {
  quoteService,
  quoteOrder,
  periodFor,
  validatePeriodInput,
  type PricePeriod,
} from '@/lib/pricing-calc';

const p = (o: Partial<PricePeriod>): PricePeriod => ({
  id: o.id ?? 'p1',
  label: o.label ?? 'Новый год',
  start_date: o.start_date ?? '2031-12-30',
  end_date: o.end_date ?? '2032-01-02',
  adjust_percent: o.adjust_percent ?? 30,
  service_id: o.service_id === undefined ? null : o.service_id,
  active: o.active ?? true,
});

describe('quoteService', () => {
  it('boarding without periods equals the legacy per-day calculation', () => {
    for (const days of [1, 3, 6, 7, 10, 30]) {
      const end = new Date(Date.UTC(2031, 4, 1 + days - 1)).toISOString().slice(0, 10);
      expect(quoteService('hotel', '2031-05-01', end, PRICING).total).toBe(
        calculateTotalPrice('hotel', days, 1, PRICING).total
      );
    }
  });

  it('home visits: price per hour x hours per day x days, week discount from 7 days', () => {
    // 15/hour, 5 h/day (08-10 + 18-21), 3 days = 225
    const q = quoteService('daycare', '2031-05-01', '2031-05-03', PRICING, [], { hoursPerDay: 5 });
    expect(q.unit).toBe('hour');
    expect(q.hoursPerDay).toBe(5);
    expect(q.total).toBe(225);
    // 2.5 h/day, 7 days: 15*2.5*7 = 262.5 -> base 263, -10% = 236
    const w = quoteService('daycare', '2031-05-01', '2031-05-07', PRICING, [], { hoursPerDay: 2.5 });
    expect(w.base).toBe(263);
    expect(w.total).toBe(Math.round(262.5 - 26.25));
    // no hours -> 0 (the API refuses such a request anyway)
    expect(quoteService('daycare', '2031-05-01', '2031-05-03', PRICING).total).toBe(0);
  });

  it('grooming is priced once, whatever the number of days, no week discount', () => {
    expect(quoteService('grooming', '2031-05-01', '2031-05-01', PRICING).total).toBe(80);
    expect(quoteService('grooming', '2031-05-01', '2031-05-10', PRICING).total).toBe(80);
    expect(quoteService('grooming', '2031-05-01', '2031-05-10', PRICING).discount).toBe(0);
  });

  it('applies the percent only to days inside the period (inclusive bounds)', () => {
    // hotel 50/day; stay 29.12..31.12 = 3 days; period starts 30.12 -> 50 + 65 + 65
    const q = quoteService('hotel', '2031-12-29', '2031-12-31', PRICING, [p({})]);
    expect(q.days).toBe(3);
    expect(q.base).toBe(180);
    expect(q.total).toBe(180);
    expect(q.periods).toEqual([{ id: 'p1', label: 'Новый год', percent: 30, days: 2 }]);
  });

  it('supports discounts (negative percent) and ignores inactive periods', () => {
    const q = quoteService('hotel', '2031-03-01', '2031-03-02', PRICING, [
      p({ start_date: '2031-03-01', end_date: '2031-03-31', adjust_percent: -20 }),
      p({ id: 'off', start_date: '2031-03-01', end_date: '2031-03-31', adjust_percent: 100, active: false }),
    ]);
    expect(q.total).toBe(80); // 50*0.8*2
    // seasonal % also applies per day to home visits: 15 * 2h * 0.8 * 2 days = 48
    const v = quoteService('daycare', '2031-03-01', '2031-03-02', PRICING, [
      p({ start_date: '2031-03-01', end_date: '2031-03-31', adjust_percent: -20 }),
    ], { hoursPerDay: 2 });
    expect(v.total).toBe(48);
  });

  it('a service-specific period beats an all-services one', () => {
    const periods = [
      p({ id: 'all', adjust_percent: 30 }),
      p({ id: 'groom', service_id: 'grooming', adjust_percent: 10 }),
    ];
    expect(periodFor('2031-12-31', 'grooming', periods)?.id).toBe('groom');
    expect(periodFor('2031-12-31', 'hotel', periods)?.id).toBe('all');
    expect(quoteService('grooming', '2031-12-31', '2031-12-31', PRICING, periods).total).toBe(88);
  });

  it('week discount applies to the adjusted sum', () => {
    // 7 days hotel, 2 of them +50%: 5*50 + 2*75 = 400, -10% = 360
    const q = quoteService('hotel', '2031-06-01', '2031-06-07', PRICING, [
      p({ start_date: '2031-06-06', end_date: '2031-06-10', adjust_percent: 50 }),
    ]);
    expect(q.base).toBe(400);
    expect(q.discount).toBe(40);
    expect(q.total).toBe(360);
  });

  it('quoteOrder sums services', () => {
    const r = quoteOrder(['hotel', 'grooming'], '2031-05-01', '2031-05-01', PRICING);
    expect(r.total).toBe(130);
  });

  it('bad dates give an empty quote instead of NaN', () => {
    expect(quoteService('hotel', 'x', '2031-01-01', PRICING).total).toBe(0);
    expect(quoteService('hotel', '2031-02-01', '2031-01-01', PRICING).days).toBe(0);
  });
});

describe('validatePeriodInput', () => {
  const today = '2031-11-01';
  const base = { label: 'Новый год', start_date: '2031-12-28', end_date: '2032-01-08', adjust_percent: 30, service_id: null };

  it('accepts a normal period', () => {
    expect(validatePeriodInput(base, [], today)).toBeNull();
  });

  it('rejects obvious mistakes with a readable message', () => {
    expect(validatePeriodInput({ ...base, label: ' ' }, [], today)).toMatch(/название/);
    expect(validatePeriodInput({ ...base, end_date: '2031-12-01' }, [], today)).toMatch(/раньше/);
    expect(validatePeriodInput({ ...base, start_date: '2031-01-01', end_date: '2031-02-01' }, [], today)).toMatch(/закончился/);
    expect(validatePeriodInput({ ...base, adjust_percent: 0 }, [], today)).toMatch(/0/);
    expect(validatePeriodInput({ ...base, adjust_percent: -95 }, [], today)).toMatch(/-90/);
    expect(validatePeriodInput({ ...base, adjust_percent: 12.5 }, [], today)).toMatch(/целым/);
    expect(validatePeriodInput({ ...base, start_date: '2031-02-30' }, [], today)).toMatch(/даты/);
  });

  it('a period that already started is allowed (only the end must be in the future)', () => {
    expect(validatePeriodInput({ ...base, start_date: '2031-10-01' }, [], today)).toBeNull();
  });

  it('overlap is refused only within the same scope and names the other period', () => {
    const existing = [p({ id: 'x', label: 'Праздники', start_date: '2032-01-01', end_date: '2032-01-05' })];
    expect(validatePeriodInput(base, existing, today)).toMatch(/«Праздники» \(01\.01\.2032/);
    expect(validatePeriodInput({ ...base, service_id: 'grooming' }, existing, today)).toBeNull();
    expect(validatePeriodInput(base, [{ ...existing[0], active: false }], today)).toBeNull();
  });
});
