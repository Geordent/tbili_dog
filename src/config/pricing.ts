// ============================================
// config/pricing.ts
// TbiliDog — Конфигурация услуг и цен
// ============================================

export type ServiceType = 'hotel' | 'daycare' | 'grooming';
export type PaymentMethod = 'cash' | 'online';
/** What the price is for: per day (boarding), per hour (home visits), once (grooming). */
export type PriceUnit = 'day' | 'hour' | 'once';

export interface Service {
  id: ServiceType;
  name: string;
  nameRu: string;
  description: string;
  pricePerDay: number;    // GEL за единицу (unit): день, час или раз
  minDays: number;        // Минимум единиц: дней (передержка) или часов в день (визиты)
  unit: PriceUnit;
  /** Home visits: minimum length of one visit in minutes (set in /admin). */
  minVisitMinutes?: number;
  icon: string;           // Lucide icon name
}

export interface PricingConfig {
  currency: string;
  services: Record<ServiceType, Service>;
  discounts: {
    weekDiscount: number;      // % скидка от 7 дней
    secondPetDiscount: number; // % скидка на второго питомца
  };
  paymentMethods: Record<PaymentMethod, { label: string; icon: string }>;
}

// ============================================
// ГЛАВНЫЙ КОНФИГ — РЕДАКТИРУЙ ЗДЕСЬ
// ============================================

export const PRICING: PricingConfig = {
  currency: 'GEL',
  
  services: {
    hotel: {
      id: 'hotel',
      name: 'Boarding',
      nameRu: 'Передержка',
      description: 'Передержка с проживанием, прогулки утром и вечером, при необходимости дневная санитарная',
      pricePerDay: 50,
      minDays: 1,
      unit: 'day',
      icon: 'Home',
    },
    daycare: {
      id: 'daycare',
      name: 'Pet sitting at your home',
      nameRu: 'Присмотр у вас дома',
      description: 'Приедем к вам домой: покормим, погуляем, поиграем. Оплата почасовая',
      pricePerDay: 15, // за час
      minDays: 2, // минимум часов в день
      unit: 'hour',
      minVisitMinutes: 60, // минимум одного визита
      icon: 'Home',
    },
    grooming: {
      id: 'grooming',
      name: 'Grooming',
      nameRu: 'Груминг',
      description: 'Стрижка, мытьё, уход за когтями',
      pricePerDay: 80, // Разовая услуга
      minDays: 1,
      unit: 'once',
      icon: 'Scissors',
    },
  },

  discounts: {
    weekDiscount: 10,      // -10% от 7 дней
    secondPetDiscount: 15, // -15% на второго питомца
  },

  paymentMethods: {
    cash: {
      label: 'Наличные при заселении',
      icon: 'Banknote',
    },
    online: {
      label: 'Перевод на карту',
      icon: 'CreditCard',
    },
  },
};

// ============================================
// ХЕЛПЕРЫ ДЛЯ РАСЧЁТА ЦЕН
// ============================================

/**
 * Считает количество дней между датами (включительно)
 */
export function calculateDays(startDate: Date, endDate: Date): number {
  const diffTime = Math.abs(endDate.getTime() - startDate.getTime());
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  return diffDays + 1; // +1 потому что включаем оба дня
}

/**
 * Расчёт итоговой цены
 */
export function calculateTotalPrice(
  serviceType: ServiceType,
  days: number,
  petsCount: number = 1,
  config: PricingConfig = PRICING
): { basePrice: number; discount: number; total: number } {
  const service = config.services[serviceType];
  const basePrice = service.pricePerDay * days * petsCount;

  let discount = 0;

  // Скидка за неделю+
  if (days >= 7) {
    discount += basePrice * (config.discounts.weekDiscount / 100);
  }

  // Скидка на второго питомца
  if (petsCount > 1) {
    const secondPetPrice = service.pricePerDay * days * (petsCount - 1);
    discount += secondPetPrice * (config.discounts.secondPetDiscount / 100);
  }

  return {
    basePrice,
    discount: Math.round(discount),
    total: Math.round(basePrice - discount),
  };
}

/**
 * Форматирование цены
 */
export function formatPrice(amount: number): string {
  return `${amount} ${PRICING.currency}`;
}

/**
 * Получить название услуги
 */
export function getServiceName(serviceType: ServiceType): string {
  return PRICING.services[serviceType]?.nameRu ?? 'Услуга';
}

/**
 * Получить название метода оплаты
 */
export function getPaymentLabel(method: PaymentMethod): string {
  return PRICING.paymentMethods[method]?.label ?? method;
}
