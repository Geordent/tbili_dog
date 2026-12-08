'use client';

// ============================================
// AdminSettings — edit prices, discounts, capacity, contacts
// ============================================

import { useRef, useState } from 'react';
import { Loader2, Save, CheckCircle2, AlertCircle, Settings, ArrowLeft, UserPlus, Trash2, ShieldCheck, Users, CalendarDays, Star, BookOpen } from 'lucide-react';
import { Link } from '@/i18n/routing';
import { PRICING, type PriceUnit } from '@/config/pricing';
import PricePeriodsAdmin from '@/components/PricePeriodsAdmin';
import BotTokenAdmin from '@/components/BotTokenAdmin';
import type { AdminPricePeriod } from '@/lib/price-periods-admin';

type ServiceId = 'hotel' | 'daycare' | 'grooming';

interface ServiceRow {
  id: ServiceId;
  price_per_day: number;
  min_days: number;
  active: boolean;
  sort_order: number;
  price_on_request: boolean;
  price_from: boolean;
  /** Home visits: minimum length of one visit, minutes (migration 026). */
  min_visit_minutes?: number;
}

interface SettingsRow {
  week_discount: number;
  second_pet_discount: number;
  max_capacity: number;
  max_per_owner: number;
  contact_phone: string | null;
  contact_instagram: string | null;
  contact_telegram: string | null;
  pricing_mode: 'fixed' | 'on_request';
  announcement: string | null;
}

// What the price is for, by service unit (src/config/pricing.ts).
const PRICE_LABELS: Record<PriceUnit, string> = {
  day: 'Цена/день (GEL)',
  hour: 'Цена/час (GEL)',
  once: 'Цена за раз (GEL)',
};

const SERVICE_LABELS: Record<ServiceId, string> = {
  hotel: 'Передержка',
  daycare: 'Присмотр у вас дома',
  grooming: 'Груминг',
};

// Keep in sync with the server-side cap (admin/settings route) and the hero
// badge layout. Enough for a short multilingual announcement, short enough not
// to break the badge on mobile.
const ANNOUNCEMENT_MAX = 250; // ticker on the landing, long texts fit
// Quick-insert emoji for the announcement (any emoji can also be pasted).
const ANNOUNCEMENT_EMOJI = ['🐾', '🐶', '🐕', '❤️', '🎄', '🎅', '❄️', '🎁', '🎉', '☀️', '🏖️', '🌸', '🍂', '🎃', '🔥', '⭐', '✅', '📅', '📞', '💬'];

interface AdminItem {
  profileId: string;
  email: string;
  fullName: string | null;
}

export default function AdminSettings({
  initialServices,
  initialSettings,
  adminName,
  initialAdmins,
  selfProfileId,
  initialPeriods = [],
}: {
  initialServices: ServiceRow[];
  initialSettings: SettingsRow | null;
  adminName: string | null;
  initialAdmins: AdminItem[];
  selfProfileId: string;
  initialPeriods?: AdminPricePeriod[];
}) {
  const [services, setServices] = useState<ServiceRow[]>(
    initialServices.map((s) => ({
      ...s,
      price_per_day: Number(s.price_per_day),
      min_days: Number(s.min_days),
      price_on_request: Boolean(s.price_on_request),
      price_from: Boolean(s.price_from),
      min_visit_minutes: Number(s.min_visit_minutes) || 60,
    }))
  );
  const announcementRef = useRef<HTMLTextAreaElement>(null);

  /** Insert an emoji at the cursor in the announcement (within the limit). */
  const insertEmoji = (emoji: string) => {
    const el = announcementRef.current;
    setSettings((p) => {
      const cur = p.announcement ?? '';
      const start = el?.selectionStart ?? cur.length;
      const end = el?.selectionEnd ?? cur.length;
      const next = cur.slice(0, start) + emoji + cur.slice(end);
      if (next.length > ANNOUNCEMENT_MAX) return p;
      requestAnimationFrame(() => {
        el?.focus();
        el?.setSelectionRange(start + emoji.length, start + emoji.length);
      });
      return { ...p, announcement: next };
    });
  };

  const [settings, setSettings] = useState<SettingsRow>({
    week_discount: Number(initialSettings?.week_discount ?? 10),
    second_pet_discount: Number(initialSettings?.second_pet_discount ?? 15),
    max_capacity: Number(initialSettings?.max_capacity ?? 3),
    max_per_owner: Number(initialSettings?.max_per_owner ?? 2),
    contact_phone: initialSettings?.contact_phone ?? '',
    contact_instagram: initialSettings?.contact_instagram ?? '',
    contact_telegram: initialSettings?.contact_telegram ?? '',
    pricing_mode: initialSettings?.pricing_mode === 'on_request' ? 'on_request' : 'fixed',
    announcement: initialSettings?.announcement ?? '',
  });

  const [status, setStatus] = useState<'idle' | 'saving' | 'success' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState('');

  // --- Admin management (immediate actions, separate from the Save button) ---
  const [admins, setAdmins] = useState<AdminItem[]>(initialAdmins);
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [adminBusy, setAdminBusy] = useState(false);
  const [adminError, setAdminError] = useState('');

  const addAdmin = async () => {
    if (adminBusy || !newAdminEmail.trim()) return;
    setAdminBusy(true);
    setAdminError('');
    try {
      const res = await fetch('/api/admin/admins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: newAdminEmail.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Не удалось добавить');
      setAdmins(data.admins);
      setNewAdminEmail('');
    } catch (e) {
      setAdminError(e instanceof Error ? e.message : 'Не удалось добавить');
    } finally {
      setAdminBusy(false);
    }
  };

  const removeAdmin = async (profileId: string) => {
    if (adminBusy) return;
    setAdminBusy(true);
    setAdminError('');
    try {
      const res = await fetch('/api/admin/admins', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Не удалось удалить');
      setAdmins(data.admins);
    } catch (e) {
      setAdminError(e instanceof Error ? e.message : 'Не удалось удалить');
    } finally {
      setAdminBusy(false);
    }
  };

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
            price_on_request: s.price_on_request,
            price_from: s.price_from,
            ...(PRICING.services[s.id]?.unit === 'hour' ? { min_visit_minutes: s.min_visit_minutes ?? 60 } : {}),
          })),
          settings: {
            week_discount: settings.week_discount,
            second_pet_discount: settings.second_pet_discount,
            max_capacity: settings.max_capacity,
            max_per_owner: settings.max_per_owner,
            contact_phone: settings.contact_phone ?? '',
            contact_instagram: settings.contact_instagram ?? '',
            contact_telegram: settings.contact_telegram ?? '',
            pricing_mode: settings.pricing_mode,
            announcement: settings.announcement ?? '',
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
      inputMode="numeric"
      // Empty while editing (instead of a forced 0 that leaves a leading zero
      // like "01" when you type over it).
      value={Number.isFinite(value) ? value : ''}
      min={props.min}
      max={props.max}
      step={props.step ?? 1}
      onChange={(e) => onChange(e.target.value === '' ? NaN : Number(e.target.value))}
      onBlur={(e) => {
        // On blur, fall back to the minimum so the saved value is always valid.
        const n = Number(e.target.value);
        onChange(Number.isFinite(n) ? n : props.min ?? 0);
      }}
      className="w-28 px-3 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-orange-300 focus:border-orange-300 outline-none"
    />
  );

  return (
    <div className="min-h-screen bg-pattern">
      {/* Header — matches the main site */}
      <header className="glass border-b border-orange-100 sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <Link href="/" className="flex items-center gap-2 group">
              <div className="w-10 h-10 bg-gradient-to-br from-orange-400 to-amber-500 rounded-xl flex items-center justify-center shadow-lg shadow-orange-200 group-hover:shadow-orange-300 transition-shadow">
                <span className="text-white text-xl">🐕</span>
              </div>
              <span className="font-bold text-gray-900 text-lg">TbiliDog</span>
            </Link>
            <Link
              href="/dashboard"
              className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-gray-700 hover:text-orange-600 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>В кабинет</span>
            </Link>
          </div>
        </div>
      </header>

      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        {/* Title */}
        <div className="mb-8">
          <div className="inline-flex items-center gap-2 px-4 py-2 bg-white rounded-full shadow-md mb-4">
            <Settings className="w-4 h-4 text-orange-500" />
            <span className="text-sm font-medium text-gray-700">Панель администратора</span>
          </div>
          <h1 className="text-2xl md:text-3xl font-bold text-gray-900">Настройки бизнеса</h1>
          <p className="text-sm text-gray-500 mt-1">
            {adminName ? `Администратор: ${adminName}` : 'Управление ценами, скидками и контактами'}
          </p>
          <div className="flex flex-wrap gap-3 mt-4">
            <Link
              href="/admin/bookings"
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-gradient-to-br from-orange-400 to-amber-500 rounded-xl shadow-lg shadow-orange-200 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-xl hover:shadow-orange-300 active:translate-y-0 active:scale-[0.98]"
            >
              <CalendarDays className="w-4 h-4" />
              Брони и календарь
            </Link>
            <Link
              href="/admin/clients"
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-gray-700 bg-white border border-gray-200 rounded-xl shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:bg-gray-50 active:translate-y-0 active:scale-[0.98]"
            >
              <Users className="w-4 h-4" />
              База клиентов
            </Link>
            <Link
              href="/admin/reviews"
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-gray-700 bg-white border border-gray-200 rounded-xl shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:bg-gray-50 active:translate-y-0 active:scale-[0.98]"
            >
              <Star className="w-4 h-4" />
              Отзывы
            </Link>
            <Link
              href="/admin/help"
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-orange-700 bg-orange-50 border border-orange-200 rounded-xl shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:bg-orange-100 active:translate-y-0 active:scale-[0.98]"
            >
              <BookOpen className="w-4 h-4" />
              Инструкция
            </Link>
          </div>
        </div>

        {/* Services / prices */}
        <section className="bg-white rounded-3xl shadow-lg p-6 mb-6">
          <h2 className="font-semibold text-gray-900 mb-4">Услуги и цены</h2>

          {/* Global pricing mode */}
          <div className="mb-5 p-4 bg-orange-50/60 rounded-xl">
            <p className="text-sm font-medium text-gray-800 mb-2">Режим цены на сайте</p>
            <div className="flex flex-col gap-2 text-sm text-gray-700">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="pricing_mode"
                  checked={settings.pricing_mode === 'fixed'}
                  onChange={() => setSettings((p) => ({ ...p, pricing_mode: 'fixed' }))}
                  className="w-4 h-4"
                />
                Фиксированная: на сайте показываются рассчитанные цены
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="pricing_mode"
                  checked={settings.pricing_mode === 'on_request'}
                  onChange={() => setSettings((p) => ({ ...p, pricing_mode: 'on_request' }))}
                  className="w-4 h-4"
                />
                Договорная: цены скрыты, клиент оставляет заявку («цена по договорённости»)
              </label>
            </div>
            <p className="text-xs text-gray-400 mt-2">
              В договорном режиме цены скрыты у всех услуг. Можно оставить общий режим
              «фиксированная» и пометить «договорная» только у отдельных услуг ниже.
            </p>
          </div>

          <div className="space-y-4">
            {services.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center gap-4 border-b border-gray-100 pb-4 last:border-0 last:pb-0">
                <div className="w-40 font-medium text-gray-800">{SERVICE_LABELS[s.id]}</div>
                <label className="flex items-center gap-2 text-sm text-gray-600">
                  {PRICE_LABELS[PRICING.services[s.id]?.unit ?? 'day']}
                  {numberField(s.price_per_day, (v) => updateService(s.id, { price_per_day: v }), { min: 0 })}
                </label>
                {/* Grooming is priced once: no minimum. Home visits: min hours per day. */}
                {PRICING.services[s.id]?.unit !== 'once' && (
                  <label className="flex items-center gap-2 text-sm text-gray-600">
                    {PRICING.services[s.id]?.unit === 'hour' ? 'Мин. часов в день' : 'Мин. дней'}
                    {numberField(s.min_days, (v) => updateService(s.id, { min_days: v }), { min: 1 })}
                  </label>
                )}
                {/* Home visits: minimum length of one visit (30-minute steps). */}
                {PRICING.services[s.id]?.unit === 'hour' && (
                  <label className="flex items-center gap-2 text-sm text-gray-600">
                    Мин. визит
                    <select
                      value={s.min_visit_minutes ?? 60}
                      onChange={(e) => updateService(s.id, { min_visit_minutes: Number(e.target.value) })}
                      className="px-3 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-orange-300 outline-none bg-white"
                    >
                      {[30, 60, 90, 120, 150, 180, 240].map((m) => (
                        <option key={m} value={m}>
                          {String(m / 60).replace('.', ',')} ч
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="flex items-center gap-2 text-sm text-gray-600">
                  <input
                    type="checkbox"
                    checked={s.active}
                    onChange={(e) => updateService(s.id, { active: e.target.checked })}
                    className="w-4 h-4"
                  />
                  Активна
                </label>
                <label className="flex items-center gap-2 text-sm text-gray-600">
                  <input
                    type="checkbox"
                    checked={s.price_on_request}
                    onChange={(e) => updateService(s.id, { price_on_request: e.target.checked })}
                    className="w-4 h-4"
                  />
                  Договорная
                </label>
                <label
                  className="flex items-center gap-2 text-sm text-gray-600"
                  title="На сайте цена показывается как «от 50 ₾/день». Расчёт суммы не меняется."
                >
                  <input
                    type="checkbox"
                    checked={s.price_from}
                    disabled={s.price_on_request}
                    onChange={(e) => updateService(s.id, { price_from: e.target.checked })}
                    className="w-4 h-4"
                  />
                  Цена «от»
                </label>
              </div>
            ))}
          </div>
          <p className="text-xs text-gray-400 mt-3">
            «Цена от» показывает на сайте «от 50 ₾/день». Итоговую сумму брони вы можете
            уточнить в календаре броней.
          </p>
        </section>

        {/* Seasonal discounts / markups — saved immediately, not with the button below */}
        <PricePeriodsAdmin
          initialPeriods={initialPeriods}
          servicePrices={Object.fromEntries(
            services.filter((s) => Number.isFinite(s.price_per_day)).map((s) => [s.id, s.price_per_day])
          )}
        />

        {/* Discounts & capacity */}
        <section className="bg-white rounded-3xl shadow-lg p-6 mb-6">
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
        <section className="bg-white rounded-3xl shadow-lg p-6 mb-6">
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
              Telegram для прямой связи (username без @)
              <input
                type="text"
                value={settings.contact_telegram ?? ''}
                onChange={(e) => setSettings((p) => ({ ...p, contact_telegram: e.target.value }))}
                className="mt-1 w-full px-3 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-orange-300 outline-none"
              />
              <span className="block mt-1 text-xs text-gray-400">
                Личный ник ситтера. Кнопки «Написать в Telegram» на сайте ведут сюда. Не ставьте сюда бота.
              </span>
            </label>
          </div>
        </section>

        {/* Announcement */}
        <section className="bg-white rounded-3xl shadow-lg p-6 mb-6">
          <h2 className="font-semibold text-gray-900 mb-1">Объявление на сайте</h2>
          <p className="text-xs text-gray-400 mb-4">
            Бежит строкой в шапке главной страницы, останавливается при наведении или касании. Оставьте пустым, чтобы скрыть.
          </p>
          <textarea
            ref={announcementRef}
            value={settings.announcement ?? ''}
            onChange={(e) =>
              setSettings((p) => ({
                ...p,
                announcement: e.target.value.slice(0, ANNOUNCEMENT_MAX),
              }))
            }
            maxLength={ANNOUNCEMENT_MAX}
            rows={2}
            placeholder="Напр.: Открыта запись на февраль, осталось 2 места 🐾"
            className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-orange-300 outline-none resize-none"
          />
          <div className="mt-2 flex flex-wrap items-center gap-1">
            <span className="text-xs text-gray-400 mr-1">Эмодзи:</span>
            {ANNOUNCEMENT_EMOJI.map((e) => (
              <button
                key={e}
                type="button"
                onClick={() => insertEmoji(e)}
                title="Вставить"
                className="w-8 h-8 rounded-lg hover:bg-orange-50 text-lg leading-none"
              >
                {e}
              </button>
            ))}
          </div>
          <div className="mt-1 flex justify-between text-xs text-gray-400">
            <span>Любой эмодзи можно и вставить из Telegram (скопировать и вставить).</span>
            <span>{(settings.announcement ?? '').length}/{ANNOUNCEMENT_MAX}</span>
          </div>
        </section>

        {/* Telegram bot token — immediate action, not part of the Save button */}
        <BotTokenAdmin />

        {/* Admins */}
        <section className="bg-white rounded-3xl shadow-lg p-6 mb-6">
          <h2 className="font-semibold text-gray-900 mb-1 flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-orange-500" />
            Администраторы
          </h2>
          <p className="text-xs text-gray-400 mb-4">
            Доступ к этой панели. Добавить можно только зарегистрированного пользователя по email.
            Последнего администратора удалить нельзя.
          </p>

          <ul className="space-y-2 mb-4">
            {admins.map((a) => (
              <li
                key={a.profileId}
                className="flex items-center justify-between gap-3 border border-gray-100 rounded-xl px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-800 truncate">
                    {a.fullName || a.email || 'Администратор'}
                    {a.profileId === selfProfileId && (
                      <span className="ml-2 text-xs text-orange-600">(вы)</span>
                    )}
                  </p>
                  {a.email && <p className="text-xs text-gray-400 truncate">{a.email}</p>}
                </div>
                <button
                  type="button"
                  onClick={() => removeAdmin(a.profileId)}
                  disabled={adminBusy || admins.length <= 1}
                  title={admins.length <= 1 ? 'Нельзя удалить последнего администратора' : 'Удалить'}
                  className="flex items-center gap-1 px-3 py-2 text-sm text-red-600 hover:bg-red-50 rounded-lg transition-colors disabled:text-gray-300 disabled:hover:bg-transparent"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </li>
            ))}
          </ul>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="email"
              value={newAdminEmail}
              onChange={(e) => setNewAdminEmail(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addAdmin();
                }
              }}
              placeholder="email пользователя"
              className="flex-1 px-3 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-orange-300 outline-none"
            />
            <button
              type="button"
              onClick={addAdmin}
              disabled={adminBusy || !newAdminEmail.trim()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-orange-500 hover:bg-orange-600 disabled:bg-orange-300 text-white font-medium rounded-lg transition-colors"
            >
              {adminBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
              Добавить
            </button>
          </div>
          {adminError && (
            <p className="mt-2 inline-flex items-center gap-1 text-red-600 text-sm">
              <AlertCircle className="w-4 h-4" /> {adminError}
            </p>
          )}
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
          Изменения вступают в силу сразу. Цены применяются к новым бронированиям; вместимость применяется к проверке доступности.
        </p>
      </div>
    </div>
  );
}
