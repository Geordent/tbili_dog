import { describe, it, expect } from 'vitest';
import { bookingFormSchema, phoneRegex } from '@/lib/validations';

const validBooking = {
  fullName: 'Анна Иванова',
  phone: '+995 555 123 456',
  petName: 'Бобик',
  petBreed: 'Лабрадор',
  petAge: '3',
  serviceType: 'hotel' as const,
  serviceTypes: ['hotel'] as const,
  paymentMethod: 'cash' as const,
  notes: '',
  startDate: '2026-02-01',
  endDate: '2026-02-05',
  totalPrice: 250,
};

describe('phoneRegex', () => {
  it('accepts common human formats', () => {
    expect(phoneRegex.test('+995 555 123 456')).toBe(true);
    expect(phoneRegex.test('+995555123456')).toBe(true);
    expect(phoneRegex.test('995555123456')).toBe(true);
    expect(phoneRegex.test('+7 999 123 4567')).toBe(true);
    expect(phoneRegex.test('(995) 555-12-34')).toBe(true);
  });

  it('rejects clearly invalid input', () => {
    expect(phoneRegex.test('abc')).toBe(false);
    expect(phoneRegex.test('12')).toBe(false);
    expect(phoneRegex.test('')).toBe(false);
    expect(phoneRegex.test('++9955')).toBe(false);
  });
});

describe('bookingFormSchema', () => {
  it('accepts a valid booking', () => {
    expect(bookingFormSchema.safeParse(validBooking).success).toBe(true);
  });

  it('rejects an invalid phone', () => {
    const r = bookingFormSchema.safeParse({ ...validBooking, phone: 'nope' });
    expect(r.success).toBe(false);
  });

  it('rejects a missing name', () => {
    const r = bookingFormSchema.safeParse({ ...validBooking, fullName: '' });
    expect(r.success).toBe(false);
  });

  it('rejects an unknown service type', () => {
    const r = bookingFormSchema.safeParse({ ...validBooking, serviceType: 'spa' });
    expect(r.success).toBe(false);
  });

  it('accepts a composite order (multiple services)', () => {
    const r = bookingFormSchema.safeParse({
      ...validBooking,
      serviceTypes: ['hotel', 'grooming'],
    });
    expect(r.success).toBe(true);
  });

  it('rejects an empty service selection', () => {
    const r = bookingFormSchema.safeParse({ ...validBooking, serviceTypes: [] });
    expect(r.success).toBe(false);
  });
});
