'use client';

// ============================================
// PricePeriodsAdmin — seasonal discounts / markups (admin)
// Immediate actions (add / switch / delete), separate from the main Save.
// Built to be hard to get wrong:
//  - live preview of the resulting daily price for every affected service;
//  - server validation with a plain message (overlap names the other period);
//  - periods never touch stored bookings, so any change is safe at any time.
// ============================================

import { useMemo, useState } from 'react';
import { CalendarRange, Loader2, Plus, Trash2, AlertCircle, Info } from 'lucide-react';
import type { AdminPricePeriod } from '@/lib/price-periods-admin';

type ServiceId = 'hotel' | 'daycare' | 'grooming';

const SERVICE_LABELS: Record<ServiceId, string> = {
  hotel: 'Передержка',
  daycare: 'Присмотр у вас дома',
  grooming: 'Груминг',
};

function fmt(d: string): string {
  return `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
}

function todayTbilisi(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tbilisi' }).format(new Date());
}

function parsePercent(raw: string): number | null {
  const t = raw.replace(/\s|%/g, '').replace(',', '.');
  if (!/^[+-]?\d+$/.test(t)) return null;
  return Number(t);
}

function adjusted(price: number, percent: number): number {
  return Math.round((price * (100 + percent)) / 100);
}

export default function PricePeriodsAdmin({
  initialPeriods,
  servicePrices,
}: {
  initialPeriods: AdminPricePeriod[];
  /** Current base price per service, for the live preview. */
  servicePrices: Partial<Record<ServiceId, number>>;
}) {
  const [periods, setPeriods] = useState<AdminPricePeriod[]>(initialPeriods);
  const [label, setLabel] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [scope, setScope] = useState<'all' | ServiceId>('all');
  const [percentRaw, setPercentRaw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const today = todayTbilisi();
  const percent = parsePercent(percentRaw);

  const preview = useMemo(() => {
    if (percent === null || percent === 0) return null;
    const ids: ServiceId[] = scope === 'all' ? ['hotel', 'daycare', 'grooming'] : [scope];
    return ids
      .filter((id) => typeof servicePrices[id] === 'number')
      .map((id) => ({
        id,
        from: servicePrices[id] as number,
        to: adjusted(servicePrices[id] as number, percent),
      }));
  }, [percent, scope, servicePrices]);

  const call = async (url: string, init: RequestInit) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(url, {
        ...init,
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось сохранить');
      setPeriods(data.periods ?? []);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сохранить');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    if (busy) return;
    if (percent === null) {
      setError('Процент целым числом, например -15 (скидка) или 30 (наценка)');
      return;
    }
    const ok = await call('/api/admin/price-periods', {
      method: 'POST',
      body: JSON.stringify({
        label,
        start_date: start,
        end_date: end,
        adjust_percent: percent,
        service_id: scope === 'all' ? null : scope,
      }),
    });
    if (ok) {
      setLabel('');
      setStart('');
      setEnd('');
      setPercentRaw('');
      setScope('all');
    }
  };

  const status = (p: AdminPricePeriod) => {
    if (!p.active) return { text: 'выключен', cls: 'bg-gray-100 text-gray-500' };
    if (p.end_date < today) return { text: 'закончился', cls: 'bg-gray-100 text-gray-500' };
    if (p.start_date <= today) return { text: 'действует сейчас', cls: 'bg-green-100 text-green-700' };
    return { text: 'запланирован', cls: 'bg-blue-50 text-blue-700' };
  };

  return (
    <section className="bg-white rounded-3xl shadow-lg p-6 mb-6">
      <div className="flex items-center gap-2 mb-1">
        <CalendarRange className="w-5 h-5 text-orange-500" />
        <h2 className="font-semibold text-gray-900">Сезонные скидки и наценки</h2>
      </div>
      <p className="text-sm text-gray-500 mb-4">
        Процент меняет цену за каждый день, который попадает в период. Минус значит скидка
        (например -15), плюс значит наценка (например 30). Если есть период для всех услуг и
        отдельный для одной услуги, для неё действует отдельный.
      </p>
      <div className="flex gap-2 p-3 mb-5 bg-blue-50 rounded-xl text-xs text-blue-800">
        <Info className="w-4 h-4 shrink-0 mt-0.5" />
        <span>
          Уже созданные и подтверждённые брони не пересчитываются. Периоды можно добавлять,
          выключать и удалять в любой момент, даже если на эти даты есть брони. Новая цена
          действует для новых заявок, на сайте она появляется в течение минуты.
        </span>
      </div>

      {/* Add form */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
        <label className="text-sm text-gray-600 sm:col-span-2">
          Название
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={60}
            placeholder="Например: Новогодние праздники"
            className="mt-1 w-full px-3 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-orange-300 outline-none"
          />
        </label>
        <label className="text-sm text-gray-600">
          С (включительно)
          <input
            type="date"
            value={start}
            onChange={(e) => {
              setStart(e.target.value);
              if (!end || end < e.target.value) setEnd(e.target.value);
            }}
            className="mt-1 w-full px-3 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-orange-300 outline-none"
          />
        </label>
        <label className="text-sm text-gray-600">
          По (включительно)
          <input
            type="date"
            value={end}
            min={start || undefined}
            onChange={(e) => setEnd(e.target.value)}
            className="mt-1 w-full px-3 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-orange-300 outline-none"
          />
        </label>
        <label className="text-sm text-gray-600">
          Для каких услуг
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value as 'all' | ServiceId)}
            className="mt-1 w-full px-3 py-2 border border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-orange-300 outline-none"
          >
            <option value="all">Все услуги</option>
            {(Object.keys(SERVICE_LABELS) as ServiceId[]).map((id) => (
              <option key={id} value={id}>
                {SERVICE_LABELS[id]}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-gray-600">
          Процент (минус скидка, плюс наценка)
          <input
            value={percentRaw}
            onChange={(e) => setPercentRaw(e.target.value)}
            inputMode="text"
            placeholder="-15 или 30"
            className="mt-1 w-full px-3 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-orange-300 outline-none"
          />
        </label>
      </div>

      {/* Live preview — the main guard against typos like 300 instead of 30 */}
      {preview && preview.length > 0 && (
        <div className="mb-3 p-3 rounded-xl bg-orange-50 text-sm text-gray-700">
          <span className="font-medium">
            {percent! < 0 ? `Скидка ${Math.abs(percent!)}%` : `Наценка ${percent}%`}
          </span>
          {' · цена за день: '}
          {preview.map((p, i) => (
            <span key={p.id}>
              {i > 0 && ', '}
              {SERVICE_LABELS[p.id]} {p.from} ₾ → <b>{p.to} ₾</b>
            </span>
          ))}
        </div>
      )}
      {percentRaw.trim() !== '' && percent === null && (
        <p className="mb-3 text-xs text-red-600">Введите целое число, например -15 или 30</p>
      )}

      <button
        type="button"
        onClick={add}
        disabled={busy || !label.trim() || !start || !end || percent === null || percent === 0}
        className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-gradient-to-br from-orange-400 to-amber-500 rounded-xl shadow disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
        Добавить период
      </button>

      {error && (
        <div className="mt-3 p-3 bg-red-50 border border-red-100 rounded-xl text-sm text-red-700 flex gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* List */}
      <div className="mt-6 space-y-2">
        {periods.length === 0 && (
          <p className="text-sm text-gray-400">Периодов пока нет. Цены везде обычные.</p>
        )}
        {periods.map((p) => {
          const st = status(p);
          return (
            <div
              key={p.id}
              className={`flex flex-wrap items-center gap-3 p-3 border rounded-xl ${p.active ? 'border-gray-100' : 'border-dashed border-gray-200 opacity-70'}`}
            >
              <div className="flex-1 min-w-[180px]">
                <div className="font-medium text-gray-800">{p.label}</div>
                <div className="text-xs text-gray-500">
                  {fmt(p.start_date)} – {fmt(p.end_date)} ·{' '}
                  {p.service_id ? SERVICE_LABELS[p.service_id as ServiceId] : 'все услуги'}
                </div>
              </div>
              <span
                className={`px-2 py-1 rounded-lg text-sm font-semibold ${p.adjust_percent < 0 ? 'bg-green-50 text-green-700' : 'bg-orange-50 text-orange-700'}`}
              >
                {p.adjust_percent > 0 ? '+' : ''}
                {p.adjust_percent}%
              </span>
              <span className={`px-2 py-1 rounded-lg text-xs ${st.cls}`}>{st.text}</span>
              <label className="flex items-center gap-1 text-xs text-gray-600">
                <input
                  type="checkbox"
                  checked={p.active}
                  disabled={busy}
                  onChange={(e) =>
                    call(`/api/admin/price-periods/${p.id}`, {
                      method: 'PATCH',
                      body: JSON.stringify({ active: e.target.checked }),
                    })
                  }
                  className="w-4 h-4"
                />
                включён
              </label>
              {confirmDelete === p.id ? (
                <span className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      await call(`/api/admin/price-periods/${p.id}`, { method: 'DELETE' });
                      setConfirmDelete(null);
                    }}
                    className="px-2 py-1 rounded-lg bg-red-500 text-white"
                  >
                    Удалить
                  </button>
                  <button type="button" onClick={() => setConfirmDelete(null)} className="px-2 py-1 text-gray-500">
                    Отмена
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(p.id)}
                  aria-label="Удалить период"
                  className="p-2 text-gray-400 hover:text-red-500"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
