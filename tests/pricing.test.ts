import { describe, it, expect } from 'vitest';
import {
  PRICING,
  calculateDays,
  calculateTotalPrice,
  formatPrice,
  getServiceName,
  type PricingConfig,
} from '@/config/pricing';

describe('calculateDays', () => {
  it('counts a single day inclusively', () => {
    expect(calculateDays(new Date('2026-01-01'), new Date('2026-01-01'))).toBe(1);
  });

  it('counts a range inclusively', () => {
    expect(calculateDays(new Date('2026-01-01'), new Date('2026-01-05'))).toBe(5);
  });
});

describe('calculateTotalPrice', () => {
  it('multiplies price per day by days (default config)', () => {
    const r = calculateTotalPrice('hotel', 2); // 50 * 2
    expect(r.basePrice).toBe(100);
    expect(r.discount).toBe(0);
    expect(r.total).toBe(100);
  });

  it('applies the 10% week discount from 7 days', () => {
    const r = calculateTotalPrice('hotel', 7); // base 350, -10% = 315
    expect(r.basePrice).toBe(350);
    expect(r.discount).toBe(35);
    expect(r.total).toBe(315);
  });

  it('uses prices from a supplied (DB-driven) config', () => {
    const config: PricingConfig = {
      ...PRICING,
      services: {
        ...PRICING.services,
        hotel: { ...PRICING.services.hotel, pricePerDay: 100 },
      },
    };
    const r = calculateTotalPrice('hotel', 2, 1, config); // 100 * 2
    expect(r.total).toBe(200);
  });

  it('respects a custom week discount from config', () => {
    const config: PricingConfig = {
      ...PRICING,
      discounts: { ...PRICING.discounts, weekDiscount: 20 },
    };
    const r = calculateTotalPrice('hotel', 7, 1, config); // 350 - 20% = 280
    expect(r.total).toBe(280);
  });
});

describe('formatPrice / getServiceName', () => {
  it('formats with currency', () => {
    expect(formatPrice(100)).toBe('100 GEL');
  });

  it('returns the russian service name', () => {
    // getServiceName reads the static config (config/pricing.ts), where hotel's
    // Russian name is 'Передержка'. The DB seed uses 'Гостиница' for the same
    // service, but this helper is config-driven (used in Telegram messages).
    expect(getServiceName('hotel')).toBe('Передержка');
  });
});
