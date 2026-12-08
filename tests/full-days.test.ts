import { describe, it, expect } from 'vitest';
import { compactDays, fullDaysAndWaiting, type RangeRow } from '@/lib/full-days';

const c = (id: string, pet: string, s: string, e: string): RangeRow => ({ id, pet_id: pet, start_date: s, end_date: e });

describe('fullDaysAndWaiting', () => {
  const range = { start: '2031-05-10', end: '2031-05-12' };

  it('finds full days and the requests waiting on them', () => {
    const confirmed = [c('a', 'p1', '2031-05-10', '2031-05-12'), c('b', 'p2', '2031-05-11', '2031-05-11')];
    const pending = [
      c('w1', 'p3', '2031-05-11', '2031-05-13'), // touches the full 11th
      c('w2', 'p4', '2031-05-12', '2031-05-12'), // 12th is not full
      c('w3', 'p5', '2031-05-01', '2031-05-09'), // outside
    ];
    const r = fullDaysAndWaiting(range, confirmed, pending, 2);
    expect(r.fullDays).toEqual(['2031-05-11']);
    expect(r.waiting.map((w) => w.id)).toEqual(['w1']);
  });

  it('counts distinct dogs; a request for an already confirmed dog is not blocked', () => {
    const confirmed = [c('a', 'p1', '2031-05-10', '2031-05-10'), c('a2', 'p1', '2031-05-10', '2031-05-10'), c('b', 'p2', '2031-05-10', '2031-05-10')];
    const pending = [c('same-dog', 'p1', '2031-05-10', '2031-05-10'), c('other', 'p9', '2031-05-10', '2031-05-10')];
    const r = fullDaysAndWaiting({ start: '2031-05-10', end: '2031-05-10' }, confirmed, pending, 2);
    expect(r.fullDays).toEqual(['2031-05-10']);
    expect(r.waiting.map((w) => w.id)).toEqual(['other']);
  });

  it('nothing full -> nothing waiting', () => {
    const r = fullDaysAndWaiting(range, [c('a', 'p1', '2031-05-10', '2031-05-12')], [c('w', 'p2', '2031-05-10', '2031-05-10')], 3);
    expect(r).toEqual({ fullDays: [], waiting: [] });
  });
});

describe('compactDays', () => {
  it('joins consecutive days into ranges', () => {
    expect(compactDays(['2031-05-10', '2031-05-11', '2031-05-12', '2031-05-15'])).toBe('10.05–12.05, 15.05');
    expect(compactDays(['2031-12-31', '2032-01-01'])).toBe('31.12–01.01');
    expect(compactDays([])).toBe('');
  });
});
