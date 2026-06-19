'use client';

// ============================================
// AdminSettings — edit prices, discounts, capacity, contacts
// ============================================

import { useState } from 'react';
import { Loader2, Save, CheckCircle2, AlertCircle } from 'lucide-react';
import { Link } from '@/i18n/routing';

type ServiceId = 'hotel' | 'daycare' | 'grooming';

interface ServiceRow {
  id: ServiceId;
  price_per_day: number;
  min_days: number;
  active: boolean;
  sort_order: number;
}

interface SettingsRow {
  week_discount: number;
  second_pet_discount: number;
  max_capacity: number;
  max_per_owner: number;
  contact_phone: string | null;
  contact_instagram: string | null;
  contact_telegram: string | null;
}

const SERVICE_LABELS: Record<ServiceId, string> = {
  hotel: 'Гостиница',
  daycare: 'Дневной присмотр',
  grooming: 'Груминг',
};

export default function AdminSettings({
  initialServices,
  initialSettings,
  adminName,
}: {
  initialServices: ServiceRow[];
  initialSettings: SettingsRow | null;
  adminName: string | null;
}) {
  const [services, setServices] = useState<ServiceRow[]>(
    initialServices.map((s) => ({
      ...s,
      price_per_day: Number(s.price_per_day),
      min_days: Number(s.min_days),
    }))
  );
  const [settings, setSettings] = useState<SettingsRow>({
    week_discount: Number(initialSettings?.week_discount ?? 10),
    second_pet_discount: Number(initialSettings?.second_pet_discount ?? 15),
    max_capacity: Number(initialSettings?.max_capacity ?? 3),
    max_per_owner: Number(initialSettings?.max_per_owner ?? 2),
    contact_phone: initialSettings?.contact_phone ?? '',
    contact_instagram: initialSettings?.contact_instagram ?? '',
    contact_telegram: initialSettings?.contact_telegram ?? '',
  });

  const [status, setStatus] = useState<'idle' | 'saving' | 'success' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState('');

  const updateService = (id: ServiceId, patch: Partial<ServiceRow>) => {
    setServices((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const handleSave = async () => {
    if (status === 'saving') return;
    setStatus('saving');
    setErrorMsg('');
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          services: services.map((s) => ({
            id: s.id,
            price_per_day: s.price_per_day,
            min_days: s.min_days,
            active: s.active,
          })),
          settings: {
            week_discount: settings.week_discount,
            second_pet_discount: settings.second_pet_discount,
            max_capacity: settings.max_capacity,
            max_per_owner: settings.max_per_owner,
            contact_phone: settings.contact_phone ?? '',
            contact_instagram: settings.contact_instagram ?? '',
            contact_telegram: settings.contact_telegram ?? '',
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ошибка сохранения');
      setStatus('success');
      setTimeout(() => setStatus('idle'), 2500);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Ошибка сохранения');
      setStatus('error');
    }
  };

  const numberField = (
    value: number,
    onChange: (v: number) => void,
    props: { min?: number; max?: number; step?: number } = {}
  ) => (
    <input
      type="number"
      value={Number.isFinite(value) ? value : 0}
      min={props.min}
      max={props.max}
      step={props.step ?? 1}
      onChange={(e) => onChange(e.target.value === '' ? 0 : Number(e.target.value))}
      className="w-28 px-3 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-orange-300 focus:border-orange-300 outline-none"
    />
  );

  return (
    <div className="min-h-screen bg-gray-50 py-10">
      <div className="max-w-3xl mx-auto px-4">
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Настройки бизнеса</h1>
            <p className="text-sm text-gray-500">
              {adminName ? `Администратор: ${adminName}` : 'Панель администратора'}
            </p>
          </div>
          <Link href="/dashboard" className="text-sm text-gray-500 hover:text-gray-700">
            ← В кабинет
          </Link>
        </div>

        {/* Services / prices */}
        <section className="bg-white rounded-2xl shadow-sm p-6 mb-6">
          <h2 className="font-semibold text-gray-900 mb-4">Услуги и цены</h2>
          <div className="space-y-4">
            {services.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center gap-4 border-b border-gray-100 pb-4 last:border-0 last:pb-0">
                <div className="w-40 font-medium text-gray-800">{SERVICE_LABELS[s.id]}</div>
                <label className="flex items-center gap-2 text-sm text-gray-600">
                  Цена/день (GEL)
                  {numberField(s.price_per_day, (v) => updateService(s.id, { price_per_day: v }), { min: 0 })}
                </label>
                <label className="flex items-center gap-2 text-sm text-gray-600">
                  Мин. дней
                  {numberField(s.min_days, (v) => updateService(s.id, { min_days: v }), { min: 1 })}
                </label>
                <label className="flex items-center gap-2 text-sm text-gray-600">
                  <input
                    type="checkbox"
                    checked={s.active}
                    onChange={(e) => updateService(s.id, { active: e.target.checked })}
                    className="w-4 h-4"
                  />
                  Активна
                </label>
              </div>
            ))}
          </div>
        </section>

        {/* Discounts & capacity */}
        <section className="bg-white rounded-2xl shadow-sm p-6 mb-6">
          <h2 className="font-semibold text-gray-900 mb-4">Скидки и вместимость</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="flex items-center justify-between text-sm text-gray-600">
              Скидка от 7 дней (%)
              {numberField(settings.week_discount, (v) => setSettings((p) => ({ ...p, week_discount: v })), { min: 0, max: 100 })}
            </label>
            <label className="flex items-center justify-between text-sm text-gray-600">
              Скидка на 2-го питомца (%)
              {numberField(settings.second_pet_discount, (v) => setSettings((p) => ({ ...p, second_pet_discount: v })), { min: 0, max: 100 })}
            </label>
            <label className="flex items-center justify-between text-sm text-gray-600">
              Макс. мест в день
              {numberField(settings.max_capacity, (v) => setSettings((p) => ({ ...p, max_capacity: v })), { min: 1 })}
            </label>
            <label className="flex items-center justify-between text-sm text-gray-600">
              Макс. питомцев на клиента
              {numberField(settings.max_per_owner, (v) => setSettings((p) => ({ ...p, max_per_owner: v })), { min: 1 })}
            </label>
          </div>
        </section>

        {/* Contacts */}
        <section className="bg-white rounded-2xl shadow-sm p-6 mb-6">
          <h2 className="font-semibold text-gray-900 mb-4">Контакты (показываются на сайте)</h2>
          <div className="space-y-4">
            <label className="block text-sm text-gray-600">
              Телефон
              <input
                type="text"
                value={settings.contact_phone ?? ''}
                onChange={(e) => setSettings((p) => ({ ...p, contact_phone: e.target.value }))}
                className="mt-1 w-full px-3 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-orange-300 outline-none"
              />
            </label>
            <label className="block text-sm text-gray-600">
              Instagram (без @)
              <input
                type="text"
                value={settings.contact_instagram ?? ''}
                onChange={(e) => setSettings((p) => ({ ...p, contact_instagram: e.target.value }))}
                className="mt-1 w-full px-3 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-orange-300 outline-none"
              />
            </label>
            <label className="block text-sm text-gray-600">
              Telegram-бот (username без @)
              <input
                type="text"
                value={settings.contact_telegram ?? ''}
                onChange={(e) => setSettings((p) => ({ ...p, contact_telegram: e.target.value }))}
                className="mt-1 w-full px-3 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-orange-300 outline-none"
              />
            </label>
          </div>
        </section>

        {/* Save */}
        <div className="flex items-center gap-4">
          <button
            onClick={handleSave}
            disabled={status === 'saving'}
            className="inline-flex items-center gap-2 px-6 py-3 bg-orange-500 hover:bg-orange-600 disabled:bg-orange-300 text-white font-semibold rounded-xl transition-colors"
          >
            {status === 'saving' ? <Loader2 className="w-5 h-5 animate-spin" /> : <Save className="w-5 h-5" />}
            Сохранить
          </button>
          {status === 'success' && (
            <span className="inline-flex items-center gap-1 text-green-600 text-sm">
              <CheckCircle2 className="w-4 h-4" /> Сохранено
            </span>
          )}
          {status === 'error' && (
            <span className="inline-flex items-center gap-1 text-red-600 text-sm">
              <AlertCircle className="w-4 h-4" /> {errorMsg}
            </span>
          )}
        </div>

        <p className="text-xs text-gray-400 mt-6">
          Изменения вступают в силу сразу. Цены применяются к новым бронированиям; вместимость — к проверке доступности.
        </p>
      </div>
    </div>
  );
}
