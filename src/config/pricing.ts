// ============================================
// config/pricing.ts
// TbiliDog — Конфигурация услуг и цен
// ============================================

export type ServiceType = 'hotel' | 'daycare' | 'grooming';
export type PaymentMethod = 'cash' | 'online';

export interface Service {
  id: ServiceType;
  name: string;
  nameRu: string;
  description: string;
  pricePerDay: number;    // GEL за день/сессию
  minDays: number;        // Минимальный срок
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
      description: 'Передержка с проживанием, утренняя и вечерняя прогулки, при необходимости дневная санитарная',
      pricePerDay: 50,
      minDays: 1,
      icon: 'Home',
    },
    daycare: {
      id: 'daycare',
      name: 'Day Care',
      nameRu: 'Дневной присмотр',
      description: 'Присмотр с 9:00 до 19:00, игры, социализация',
      pricePerDay: 30,
      minDays: 1,
      icon: 'Sun',
    },
    grooming: {
      id: 'grooming',
      name: 'Grooming',
      nameRu: 'Груминг',
      description: 'Стрижка, мытьё, уход за когтями',
      pricePerDay: 80, // Разовая услуга
      minDays: 1,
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
