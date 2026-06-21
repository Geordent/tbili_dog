'use client';

// ============================================
// BookingsCalendar — admin booking management on an interactive calendar
// Built on react-day-picker (already used in the booking form).
// Colored days by occupancy, dog-count badge, click a day to view/edit
// bookings or add a manual one. Completed bookings are read-only.
// ============================================

import { useCallback, useEffect, useMemo, useState } from 'react';
import { DayPicker } from 'react-day-picker';
import { ru } from 'date-fns/locale';
import {
  format,
  parseISO,
  startOfMonth,
  endOfMonth,
  eachDayOfInterval,
  addMonths,
} from 'date-fns';
import {
  Loader2,
  Plus,
  Phone,
  Send,
  PawPrint,
  Check,
  X,
  Ban,
  Pencil,
  AlertCircle,
} from 'lucide-react';

type ServiceType = 'hotel' | 'daycare' | 'grooming';

interface Booking {
  id: string;
  start_date: string;
  end_date: string;
  service_type: string;
  status: string;
  total_price: number;
  notes: string | null;
  profiles: { full_name: string; phone: string; telegram_username: string | null } | null;
  pets: { name: string; breed: string | null } | null;
}

const SERVICE_LABELS: Record<string, string> = {
  hotel: 'Гостиница',
  daycare: 'Дневной присмотр',
  grooming: 'Груминг',
};
const STATUS_LABELS: Record<string, string> = {
  pending: '⏳ Ожидает',
  confirmed: '✅ Подтверждено',
  completed: '✔️ Завершено',
};
const STATUS_BADGE: Record<string, string> = {
  pending: 'bg-amber-50 text-amber-700 border-amber-200',
  confirmed: 'bg-sage-50 text-sage-700 border-sage-200',
  completed: 'bg-blue-50 text-blue-700 border-blue-200',
};

const fmt = (d: Date) => format(d, 'yyyy-MM-dd');

const emptyForm = {
  fullName: '',
  phone: '',
  petName: '',
  petBreed: '',
  serviceType: 'hotel' as ServiceType,
  startDate: '',
  endDate: '',
  totalPrice: '',
  notes: '',
};

export default function BookingsCalendar() {
  const today = useMemo(() => new Date(), []);
  const [month, setMonth] = useState<Date>(startOfMonth(today));
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [maxCapacity, setMaxCapacity] = useState(3);
  const [loading, setLoading] = useState(true);
  const [selectedDay, setSelectedDay] = useState<Date | null>(null);

  // create / edit form
  const [form, setForm] = useState({ ...emptyForm });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Navigation bounds: one year back/forward (no point paging further).
  const startBound = useMemo(() => addMonths(startOfMonth(today), -12), [today]);
  const endBound = useMemo(() => addMonths(startOfMonth(today), 12), [today]);

  const loadMonth = useCallback(async (m: Date) => {
    setLoading(true);
    try {
      const from = fmt(startOfMonth(m));
      const to = fmt(endOfMonth(m));
      const res = await fetch(`/api/admin/bookings?from=${from}&to=${to}`);
      const data = await res.json();
      if (res.ok) {
        setBookings(data.bookings || []);
        setMaxCapacity(data.maxCapacity || 3);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMonth(month);
  }, [month, loadMonth]);

  // Per-day occupancy map: { 'yyyy-MM-dd': {count, hasPending, hasConfirmed} }
  const dayInfo = useMemo(() => {
    const map = new Map<string, { count: number; hasPending: boolean; hasConfirmed: boolean }>();
    for (const b of bookings) {
      let days: Date[] = [];
      try {
        days = eachDayOfInterval({ start: parseISO(b.start_date), end: parseISO(b.end_date) });
      } catch {
        continue;
      }
      for (const d of days) {
        const k = fmt(d);
        const cur = map.get(k) || { count: 0, hasPending: false, hasConfirmed: false };
        cur.count += 1;
        if (b.status === 'pending') cur.hasPending = true;
        else cur.hasConfirmed = true;
        map.set(k, cur);
      }
    }
    return map;
  }, [bookings]);

  // Bookings active on the selected day.
  const dayBookings = useMemo(() => {
    if (!selectedDay) return [];
    const k = fmt(selectedDay);
    return bookings.filter((b) => b.start_date <= k && b.end_date >= k);
  }, [bookings, selectedDay]);

  const refresh = () => loadMonth(month);

  const openCreate = (day: Date) => {
    setEditingId(null);
    setError('');
    setForm({ ...emptyForm, startDate: fmt(day), endDate: fmt(day) });
    setShowForm(true);
  };

  const openEdit = (b: Booking) => {
    setEditingId(b.id);
    setError('');
    setForm({
      fullName: b.profiles?.full_name || '',
      phone: b.profiles?.phone || '',
      petName: b.pets?.name || '',
      petBreed: b.pets?.breed || '',
      serviceType: (b.service_type as ServiceType) || 'hotel',
      startDate: b.start_date,
      endDate: b.end_date,
      totalPrice: String(b.total_price ?? ''),
      notes: b.notes || '',
    });
    setShowForm(true);
  };

  const submitForm = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const res = editingId
        ? await fetch(`/api/admin/bookings/${editingId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              startDate: form.startDate,
              endDate: form.endDate,
              serviceType: form.serviceType,
              totalPrice: form.totalPrice,
              notes: form.notes,
            }),
          })
        : await fetch('/api/admin/bookings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(form),
          });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ошибка');
      setShowForm(false);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (id: string, status: string) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/bookings/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ошибка');
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Calendar */}
      <section className="bg-white rounded-3xl shadow-lg p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold text-gray-900">Календарь броней</h2>
          {loading && <Loader2 className="w-4 h-4 animate-spin text-orange-400" />}
        </div>

        <div className="calendar-wrapper flex justify-center">
          <DayPicker
            mode="single"
            month={month}
            onMonthChange={setMonth}
            startMonth={startBound}
            endMonth={endBound}
            selected={selectedDay ?? undefined}
            onDayClick={(d) => {
              setSelectedDay(d);
              setShowForm(false);
            }}
            locale={ru}
            showOutsideDays
            modifiers={{
              full: (d) => {
                const i = dayInfo.get(fmt(d));
                return !!i && i.count >= maxCapacity;
              },
              pending: (d) => {
                const i = dayInfo.get(fmt(d));
                return !!i && i.hasPending && i.count < maxCapacity;
              },
              confirmed: (d) => {
                const i = dayInfo.get(fmt(d));
                return !!i && i.hasConfirmed && !i.hasPending && i.count < maxCapacity;
              },
            }}
            modifiersClassNames={{
              full: 'bg-red-100 text-red-700 font-bold',
              pending: 'bg-amber-100 text-amber-800 font-bold',
              confirmed: 'bg-sage-100 text-sage-800 font-bold',
            }}
            components={{
              DayButton(props) {
                const { day, modifiers, children, ...rest } = props;
                void modifiers;
                void children;
                const info = dayInfo.get(fmt(day.date));
                return (
                  <button {...rest} className={`${rest.className ?? ''} relative`}>
                    {day.date.getDate()}
                    {maxCapacity > 1 && info && info.count > 0 && (
                      <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-orange-500 text-white text-[10px] font-bold inline-flex items-center justify-center">
                        {info.count}
                      </span>
                    )}
                  </button>
                );
              },
            }}
            classNames={{
              month_caption: 'flex justify-center pt-1 items-center mb-2 text-base font-bold text-gray-900',
              nav: 'flex items-center justify-between absolute w-full px-1',
              button_previous: 'h-8 w-8 inline-flex items-center justify-center rounded-lg hover:bg-orange-50 disabled:opacity-30',
              button_next: 'h-8 w-8 inline-flex items-center justify-center rounded-lg hover:bg-orange-50 disabled:opacity-30',
              weekday: 'text-gray-500 font-semibold text-xs py-2',
              day: 'p-0.5',
              day_button: 'h-10 w-10 mx-auto rounded-xl hover:bg-orange-50 inline-flex items-center justify-center text-gray-900 font-medium',
              today: 'font-bold',
              selected: 'ring-2 ring-orange-400 rounded-xl',
              outside: 'text-gray-300 opacity-50',
            }}
          />
        </div>

        {/* Legend */}
        <div className="flex flex-wrap gap-3 mt-3 text-xs text-gray-500">
          <span className="inline-flex items-center gap-1"><span className="w-3 h-3 rounded bg-amber-200" /> ожидает</span>
          <span className="inline-flex items-center gap-1"><span className="w-3 h-3 rounded bg-sage-200" /> подтверждено</span>
          <span className="inline-flex items-center gap-1"><span className="w-3 h-3 rounded bg-red-200" /> мест нет</span>
          {maxCapacity > 1 && <span>цифра — собак в день (из {maxCapacity})</span>}
        </div>
      </section>

      {/* Day panel */}
      <section className="bg-white rounded-3xl shadow-lg p-5">
        {!selectedDay ? (
          <p className="text-sm text-gray-400">Выберите день в календаре, чтобы увидеть брони или добавить новую.</p>
        ) : (
          <>
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-semibold text-gray-900">
                {format(selectedDay, 'd MMMM yyyy', { locale: ru })}
              </h2>
              <button
                type="button"
                onClick={() => openCreate(selectedDay)}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-orange-500 hover:bg-orange-600 text-white text-sm font-medium rounded-xl"
              >
                <Plus className="w-4 h-4" /> Бронь
              </button>
            </div>

            {error && (
              <p className="mb-3 inline-flex items-center gap-1 text-red-600 text-sm">
                <AlertCircle className="w-4 h-4" /> {error}
              </p>
            )}

            {/* Create / edit form */}
            {showForm && (
              <div className="mb-4 p-4 border border-orange-100 rounded-2xl bg-orange-50/40 space-y-2">
                <p className="text-sm font-semibold text-gray-800">
                  {editingId ? 'Изменить бронь' : 'Новая бронь'}
                </p>
                {!editingId && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input className="input" placeholder="Имя клиента" value={form.fullName}
                      onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))} />
                    <input className="input" placeholder="Телефон" value={form.phone}
                      onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
                    <input className="input" placeholder="Кличка" value={form.petName}
                      onChange={(e) => setForm((f) => ({ ...f, petName: e.target.value }))} />
                    <input className="input" placeholder="Порода" value={form.petBreed}
                      onChange={(e) => setForm((f) => ({ ...f, petBreed: e.target.value }))} />
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="text-xs text-gray-500">Заезд
                    <input type="date" className="input" value={form.startDate}
                      onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))} />
                  </label>
                  <label className="text-xs text-gray-500">Выезд
                    <input type="date" className="input" value={form.endDate}
                      onChange={(e) => setForm((f) => ({ ...f, endDate: e.target.value }))} />
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <select className="input" value={form.serviceType}
                    onChange={(e) => setForm((f) => ({ ...f, serviceType: e.target.value as ServiceType }))}>
                    <option value="hotel">Гостиница</option>
                    <option value="daycare">Дневной присмотр</option>
                    <option value="grooming">Груминг</option>
                  </select>
                  <input className="input" placeholder="Сумма (GEL)" inputMode="numeric" value={form.totalPrice}
                    onChange={(e) => setForm((f) => ({ ...f, totalPrice: e.target.value }))} />
                </div>
                <input className="input w-full" placeholder="Комментарий" value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
                <div className="flex gap-2 pt-1">
                  <button type="button" disabled={busy} onClick={submitForm}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-orange-500 hover:bg-orange-600 disabled:bg-orange-300 text-white text-sm font-medium rounded-xl">
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                    Сохранить
                  </button>
                  <button type="button" onClick={() => setShowForm(false)}
                    className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-xl">Отмена</button>
                </div>
              </div>
            )}

            {/* Bookings on this day */}
            {dayBookings.length === 0 ? (
              <p className="text-sm text-gray-400">На этот день броней нет.</p>
            ) : (
              <ul className="space-y-3">
                {dayBookings.map((b) => {
                  const completed = b.status === 'completed';
                  return (
                    <li key={b.id} className="border border-gray-100 rounded-2xl p-4">
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <span className={`text-xs px-2 py-0.5 rounded-full border ${STATUS_BADGE[b.status] || 'bg-gray-50 text-gray-500 border-gray-200'}`}>
                          {STATUS_LABELS[b.status] || b.status}
                        </span>
                        <span className="text-sm font-semibold text-gray-800">{b.total_price} GEL</span>
                      </div>
                      <p className="text-sm font-medium text-gray-900">
                        {b.profiles?.full_name || 'Клиент'}
                      </p>
                      <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-gray-500 mt-0.5">
                        {b.profiles?.phone && <span className="inline-flex items-center gap-1"><Phone className="w-3 h-3" />{b.profiles.phone}</span>}
                        {b.profiles?.telegram_username && <span className="inline-flex items-center gap-1"><Send className="w-3 h-3" />@{b.profiles.telegram_username.replace(/^@/, '')}</span>}
                        <span className="inline-flex items-center gap-1"><PawPrint className="w-3 h-3" />{b.pets?.name || '—'}{b.pets?.breed ? ` · ${b.pets.breed}` : ''}</span>
                      </div>
                      <p className="text-xs text-gray-500 mt-1">
                        {format(parseISO(b.start_date), 'dd.MM.yyyy')} — {format(parseISO(b.end_date), 'dd.MM.yyyy')} · {SERVICE_LABELS[b.service_type] || b.service_type}
                      </p>
                      {b.notes && <p className="text-xs text-gray-400 mt-1">💬 {b.notes}</p>}

                      {/* Actions */}
                      <div className="flex flex-wrap gap-2 mt-3">
                        {completed ? (
                          <span className="text-xs text-gray-400">Завершено — только просмотр</span>
                        ) : (
                          <>
                            {b.status === 'pending' && (
                              <button type="button" disabled={busy} onClick={() => setStatus(b.id, 'confirmed')}
                                className="inline-flex items-center gap-1 px-3 py-2 text-xs text-sage-700 bg-sage-50 hover:bg-sage-100 rounded-lg">
                                <Check className="w-3.5 h-3.5" /> Подтвердить
                              </button>
                            )}
                            {b.status === 'pending' && (
                              <button type="button" disabled={busy} onClick={() => setStatus(b.id, 'rejected')}
                                className="inline-flex items-center gap-1 px-3 py-2 text-xs text-red-600 bg-red-50 hover:bg-red-100 rounded-lg">
                                <X className="w-3.5 h-3.5" /> Отклонить
                              </button>
                            )}
                            {b.status === 'confirmed' && (
                              <button type="button" disabled={busy} onClick={() => setStatus(b.id, 'cancelled')}
                                className="inline-flex items-center gap-1 px-3 py-2 text-xs text-red-600 bg-red-50 hover:bg-red-100 rounded-lg">
                                <Ban className="w-3.5 h-3.5" /> Отменить
                              </button>
                            )}
                            <button type="button" disabled={busy} onClick={() => openEdit(b)}
                              className="inline-flex items-center gap-1 px-3 py-2 text-xs text-gray-600 bg-gray-50 hover:bg-gray-100 rounded-lg">
                              <Pencil className="w-3.5 h-3.5" /> Изменить
                            </button>
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </section>
    </div>
  );
}
