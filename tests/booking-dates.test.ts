import { describe, it, expect } from 'vitest';
import {
  isValidIsoDate,
  inclusiveDays,
  validateStayDates,
  validateStayRange,
  validateAvailabilityWindow,
  MAX_STAY_DAYS,
  MAX_AVAILABILITY_RANGE_DAYS,
} from '@/lib/booking-dates';

const TODAY = '2026-06-10';

describe('isValidIsoDate', () => {
  it('accepts real dates', () => {
    expect(isValidIsoDate('2026-06-10')).toBe(true);
    expect(isValidIsoDate('2028-02-29')).toBe(true);
  });
  it('rejects malformed or impossible dates', () => {
    expect(isValidIsoDate('2026-02-31')).toBe(false);
    expect(isValidIsoDate('2026-13-01')).toBe(false);
    expect(isValidIsoDate('zzz')).toBe(false);
    expect(isValidIsoDate('2026-6-1')).toBe(false);
    expect(isValidIsoDate('')).toBe(false);
  });
});

describe('inclusiveDays', () => {
  it('counts both ends', () => {
    expect(inclusiveDays('2026-06-10', '2026-06-10')).toBe(1);
    expect(inclusiveDays('2026-06-10', '2026-06-16')).toBe(7);
  });
});

describe('validateStayDates', () => {
  it('accepts a normal future stay and today', () => {
    expect(validateStayDates('2026-06-10', '2026-06-12', TODAY)).toBeNull();
    expect(validateStayDates('2026-07-01', '2026-07-01', TODAY)).toBeNull();
  });
  it('rejects bad format, order, past and too-long stays', () => {
    expect(validateStayDates('garbage', '2026-07-01', TODAY)).toBe('format');
    expect(validateStayDates('2026-07-05', '2026-07-01', TODAY)).toBe('order');
    expect(validateStayDates('2026-06-09', '2026-06-12', TODAY)).toBe('past');
    expect(validateStayDates('2026-07-01', '2036-07-01', TODAY)).toBe('too_long');
  });
  it('allows exactly MAX_STAY_DAYS but not one more', () => {
    const start = '2026-07-01';
    const lastOk = new Date(Date.parse(`${start}T00:00:00Z`) + (MAX_STAY_DAYS - 1) * 86_400_000)
      .toISOString().slice(0, 10);
    const tooLong = new Date(Date.parse(`${start}T00:00:00Z`) + MAX_STAY_DAYS * 86_400_000)
      .toISOString().slice(0, 10);
    expect(validateStayDates(start, lastOk, TODAY)).toBeNull();
    expect(validateStayDates(start, tooLong, TODAY)).toBe('too_long');
  });
});

describe('validateStayRange (ongoing stays may start in the past)', () => {
  it('does not apply the past rule', () => {
    expect(validateStayRange('2026-01-01', '2026-01-05')).toBeNull();
  });
  it('still rejects bad input', () => {
    expect(validateStayRange('2026-01-05', '2026-01-01')).toBe('order');
    expect(validateStayRange('x', '2026-01-01')).toBe('format');
  });
});

describe('validateAvailabilityWindow', () => {
  it('accepts a normal window', () => {
    expect(validateAvailabilityWindow('2026-06-01', '2026-08-31')).toBeNull();
  });
  it('rejects the huge range and bad input', () => {
    expect(validateAvailabilityWindow('2000-01-01', '9999-12-31')).not.toBeNull();
    expect(validateAvailabilityWindow('2026-06-01', '2026-05-01')).not.toBeNull();
    expect(validateAvailabilityWindow('a', 'b')).not.toBeNull();
  });
  it('allows exactly the max window', () => {
    const from = '2026-01-01';
    const to = new Date(Date.parse(`${from}T00:00:00Z`) + (MAX_AVAILABILITY_RANGE_DAYS - 1) * 86_400_000)
      .toISOString().slice(0, 10);
    expect(validateAvailabilityWindow(from, to)).toBeNull();
  });
});
