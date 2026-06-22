import { describe, it, expect } from 'vitest';
import { normalizePhone, toFullPhone } from '@/lib/phone';

describe('normalizePhone', () => {
  it('keeps only digits', () => {
    expect(normalizePhone('+995 555 123 456')).toBe('995555123456');
    expect(normalizePhone('(555) 12-34-56')).toBe('555123456');
  });

  it('handles empty / nullish input', () => {
    expect(normalizePhone('')).toBe('');
    expect(normalizePhone(null)).toBe('');
    expect(normalizePhone(undefined)).toBe('');
  });
});

describe('toFullPhone', () => {
  it('prefixes a bare Georgian national number with the 995 country code', () => {
    expect(toFullPhone('555123456')).toBe('995555123456');
    expect(toFullPhone('555 12 34 56')).toBe('995555123456');
  });

  it('leaves a number that already has a country code unchanged', () => {
    expect(toFullPhone('+995 555 123 456')).toBe('995555123456');
    expect(toFullPhone('+7 912 345 67 89')).toBe('79123456789');
  });

  it('canonicalises the same person written two ways to one value', () => {
    expect(toFullPhone('555123456')).toBe(toFullPhone('+995 555 123 456'));
  });

  it('does NOT collapse two different numbers that share trailing digits', () => {
    // Old `LIKE '%last9'` match treated these as the same person; exact equality
    // on toFullPhone keeps them distinct.
    expect(toFullPhone('+995 555 123 456')).not.toBe(toFullPhone('+7 700 555 123 456'));
  });

  it('returns empty string for empty input', () => {
    expect(toFullPhone('')).toBe('');
  });
});
