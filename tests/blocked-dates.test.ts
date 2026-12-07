import { describe, it, expect } from 'vitest';
import { validateBlockInput } from '@/lib/blocked-dates';

const today = '2031-05-10';
const ok = { start_date: '2031-05-10', end_date: '2031-05-12', reason: 'выходной' };

describe('validateBlockInput', () => {
  it('accepts a normal range, starting today, single day, no reason', () => {
    expect(validateBlockInput(ok, today)).toBeNull();
    expect(validateBlockInput({ ...ok, end_date: '2031-05-10' }, today)).toBeNull();
    expect(validateBlockInput({ ...ok, reason: '' }, today)).toBeNull();
  });
  it('rejects bad formats and impossible dates', () => {
    expect(validateBlockInput({ ...ok, start_date: '10.05.2031' }, today)).toMatch(/ГГГГ/);
    expect(validateBlockInput({ ...ok, end_date: '2031-02-30' }, today)).toMatch(/ГГГГ/);
  });
  it('rejects reversed ranges and the past', () => {
    expect(validateBlockInput({ ...ok, start_date: '2031-05-13' }, today)).toMatch(/раньше/);
    expect(validateBlockInput({ ...ok, start_date: '2031-05-09' }, today)).toMatch(/прошедшие/);
  });
  it('rejects ranges longer than about a year and over-long reasons', () => {
    expect(validateBlockInput({ ...ok, end_date: '2033-05-10' }, today)).toMatch(/длинный/);
    expect(validateBlockInput({ ...ok, reason: 'x'.repeat(201) }, today)).toMatch(/Причина/);
  });
});
