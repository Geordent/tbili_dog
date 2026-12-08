// ============================================
// PriceList — public "Services and prices" block for the landing page.
// Same display rules as the service tiles in BookingForm:
//  - global pricing mode "on_request" or a per-service flag -> "by agreement"
//  - per-service "price from" flag -> "from X / day"
//  - inactive services are hidden (fallback: all services if none configured)
// Server-side component: no state, no browser APIs.
// ============================================

import { useTranslations } from 'next-intl';
import { Home, HeartHandshake, Scissors } from 'lucide-react';
import type { PricingConfig, ServiceType } from '@/config/pricing';
import type { ServiceRow } from '@/lib/settings';

const ICONS: Record<ServiceType, React.ReactNode> = {
  hotel: <Home className="w-7 h-7" />,
  daycare: <HeartHandshake className="w-7 h-7" />,
  grooming: <Scissors className="w-7 h-7" />,
};

interface PriceListProps {
  pricing: PricingConfig;
  services: ServiceRow[];
  pricingMode: 'fixed' | 'on_request';
  weekDiscount: number;
  hasSeasonalPeriods: boolean;
}

export default function PriceList({
  pricing,
  services,
  pricingMode,
  weekDiscount,
  hasSeasonalPeriods,
}: PriceListProps) {
  const t = useTranslations('priceList');
  const ts = useTranslations('services');

  const all = Object.keys(pricing.services) as ServiceType[];
  const active = new Set(services.filter((s) => s.active).map((s) => s.id));
  const keys = active.size === 0 ? all : all.filter((k) => active.has(k));
  const byId = new Map(services.map((s) => [s.id, s]));

  const globalOnRequest = pricingMode === 'on_request';

  return (
    <section id="prices" className="py-16 scroll-mt-20">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center mb-10">
          <h3 className="text-2xl sm:text-3xl font-bold text-gray-900 mb-2">{t('title')}</h3>
          <p className="text-gray-500">{t('subtitle')}</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {keys.map((key) => {
            const service = pricing.services[key];
            const row = byId.get(key);
            const onRequest = globalOnRequest || Boolean(row?.price_on_request);
            const priceFrom = Boolean(row?.price_from);
            const price = service.pricePerDay;

            return (
              <div
                key={key}
                className="bg-white rounded-3xl shadow-lg p-6 flex flex-col text-center"
              >
                <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-orange-100 text-orange-500 flex items-center justify-center">
                  {ICONS[key]}
                </div>
                <h4 className="text-lg font-bold text-gray-900 mb-1">{ts(`${key}.name`)}</h4>
                <p className="text-sm text-gray-500 mb-4 flex-1">{ts(`${key}.description`)}</p>
                {/* Same soft orange gradient as the hero heading (owner's choice) */}
                <p className="text-2xl font-bold text-gradient">
                  {onRequest
                    ? t('onRequest')
                    : service.unit === 'hour'
                      ? t(priceFrom ? 'fromPerHour' : 'perHour', { price })
                      : service.unit === 'once'
                        ? t(priceFrom ? 'fromPerOnce' : 'perOnce', { price })
                        : t(priceFrom ? 'fromPerDay' : 'perDay', { price })}
                </p>
                {!onRequest && service.unit === 'hour' && (
                  <p className="text-xs text-gray-400 mt-2">
                    {t('minVisit', { hours: String((service.minVisitMinutes ?? 60) / 60).replace('.', ',') })}
                    {service.minDays > 1 ? `, ${t('minHours', { hours: service.minDays })}` : ''}
                  </p>
                )}
                {!onRequest && service.unit === 'day' && service.minDays > 1 && (
                  <p className="text-xs text-gray-400 mt-2">{t('minDays', { days: service.minDays })}</p>
                )}
              </div>
            );
          })}
        </div>

        {!globalOnRequest && weekDiscount > 0 && (
          <p className="text-center text-sm text-gray-600 mt-6">{t('weekDiscount', { percent: weekDiscount })}</p>
        )}
        {!globalOnRequest && hasSeasonalPeriods && (
          <p className="text-center text-sm text-gray-500 mt-2">{t('seasonNote')}</p>
        )}

        <div className="text-center mt-8">
          <a
            href="#booking"
            className="inline-flex items-center justify-center px-8 py-3 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white font-bold rounded-2xl shadow-lg shadow-orange-200 transition-all"
          >
            {t('cta')}
          </a>
        </div>
      </div>
    </section>
  );
}
