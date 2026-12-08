'use client';

// ============================================
// BookingsCalendar — admin booking management on an interactive calendar
// Built on react-day-picker (already used in the booking form).
// Colored days by occupancy, dog-count badge, click a day to view/edit
// bookings or add a manual one. Completed bookings are read-only.
// ============================================

import { useCallback, useEffect, useMemo, useState } from 'react';
import { DayPicker } from 'react-day-picker';
import BlockedDatesPanel from '@/components/BlockedDatesPanel';
import type { BlockedRange } from '@/lib/blocked-dates';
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
  Search,
} from 'lucide-react';
import { REJECT_REASONS, MAX_STATUS_REASON } from '@/lib/booking-reasons';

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
  pet_id?: string;
  service_types?: string[] | null;
  visit_slots?: { start: string; end: string }[] | null;
  hours_per_day?: number | null;
}

/** Only boarding takes a place (migration 026); home visits / grooming do not. */
function takesPlace(b: Pick<Booking, 'service_type' | 'service_types'>): boolean {
  return b.service_type === 'hotel' || (b.service_types ?? []).includes('hotel');
}
function isHomeVisit(b: Pick<Booking, 'service_type' | 'service_types'>): boolean {
  return b.service_type === 'daycare' || (b.service_types ?? []).includes('daycare');
}

interface ClientResult {
  id: string;
  fullName: string;
  phone: string;
  telegramUsername: string | null;
  pets: { name: string; breed: string | null }[];
}

const SERVICE_LABELS: Record<string, string> = {
  hotel: 'Передержка',
  daycare: 'Присмотр у вас дома',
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
  const [blocked, setBlocked] = useState<BlockedRange[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedDay, setSelectedDay] = useState<Date | null>(null);
  // Booking to highlight when opened from a link (/admin/bookings?date=…&booking=…).
  const [focusId, setFocusId] = useState<string | null>(null);

  // Deep link from the client card in /admin/clients: open the month and day
  // of that booking (a request far ahead was easy to miss otherwise).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const date = params.get('date');
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const d = parseISO(date);
    if (Number.isNaN(d.getTime())) return;
    setMonth(startOfMonth(d));
    setSelectedDay(d);
    const id = params.get('booking');
    if (id && /^[0-9a-f-]{36}$/i.test(id)) setFocusId(id);
  }, []);

  // Once the linked booking is rendered, scroll it into view (once).
  const [scrolledTo, setScrolledTo] = useState<string | null>(null);
  useEffect(() => {
    if (!focusId || scrolledTo === focusId) return;
    const el = document.getElementById(`booking-${focusId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setScrolledTo(focusId);
    }
    // bookings / selectedDay: the element appears after the month is loaded.
  }, [focusId, scrolledTo, bookings, selectedDay]);

  // create / edit form
  const [form, setForm] = useState({ ...emptyForm });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // client picker (manual booking)
  const [clientMode, setClientMode] = useState<'new' | 'existing'>('new');
  const [clientQuery, setClientQuery] = useState('');
  const [clientResults, setClientResults] = useState<ClientResult[]>([]);
  const [chosen, setChosen] = useState<ClientResult | null>(null);

  // Inline note editor for frozen (past) bookings — only the note is editable.
  const [noteEditId, setNoteEditId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');

  // Reject / cancel with an optional reason shown to the client.
  const [reasonFor, setReasonFor] = useState<{ id: string; status: 'rejected' | 'cancelled' } | null>(null);
  const [reasonChoice, setReasonChoice] = useState<string>('ns');
  const [reasonText, setReasonText] = useState('');
  // Shown after a status change the client could not be told about.
  const [notice, setNotice] = useState('');

  // Navigation bounds: one year back/forward (no point paging further).
  const startBound = useMemo(() => addMonths(startOfMonth(today), -12), [today]);
  const endBound = useMemo(() => addMonths(startOfMonth(today), 12), [today]);
  const todayStr = fmt(today); // for "no past start date" guards on the create form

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
        setBlocked(data.blocked || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMonth(month);
  }, [month, loadMonth]);

  // Debounced client search for the picker.
  useEffect(() => {
    if (clientMode !== 'existing' || chosen) return;
    const q = clientQuery.trim();
    if (q.length < 2) {
      setClientResults([]);
      return;
    }
    const ctrl = new AbortController();
    const tmr = setTimeout(async () => {
      try {
        const res = await fetch(`/api/admin/clients/search?q=${encodeURIComponent(q)}`, {
          signal: ctrl.signal,
        });
        const data = await res.json();
        if (res.ok) setClientResults(data.clients || []);
      } catch {
        /* ignore (includes AbortError when a newer search supersedes this one) */
      }
    }, 300);
    // Abort the in-flight request on the next keystroke so a slow earlier
    // response can't land after — and overwrite — a newer one.
    return () => {
      clearTimeout(tmr);
      ctrl.abort();
    };
  }, [clientQuery, clientMode, chosen]);

  // Per-day map: { 'yyyy-MM-dd': {confirmed, pending} }. Only confirmed
  // bookings take a place (migration 024); requests are shown separately.
  const dayInfo = useMemo(() => {
    // confirmed = distinct dogs in confirmed (or completed) bookings, exactly
    // how the database counts places; pending = number of open requests.
    const pets = new Map<string, Set<string>>();
    const pending = new Map<string, number>();
    const visits = new Map<string, number>();
    for (const b of bookings) {
      let days: Date[] = [];
      try {
        days = eachDayOfInterval({ start: parseISO(b.start_date), end: parseISO(b.end_date) });
      } catch {
        continue;
      }
      for (const d of days) {
        const k = fmt(d);
        // Home visits: own counter (🏠), never part of the places.
        if (isHomeVisit(b) && !takesPlace(b)) {
          if (b.status !== 'cancelled' && b.status !== 'rejected') visits.set(k, (visits.get(k) ?? 0) + 1);
          if (b.status === 'pending') pending.set(k, (pending.get(k) ?? 0) + 1);
          continue;
        }
        if (b.status === 'pending') {
          if (takesPlace(b)) pending.set(k, (pending.get(k) ?? 0) + 1);
        } else if ((b.status === 'confirmed' || b.status === 'completed') && takesPlace(b)) {
          if (!pets.has(k)) pets.set(k, new Set());
          pets.get(k)!.add(b.pet_id ?? b.id);
        }
      }
    }
    const map = new Map<string, { confirmed: number; pending: number; visits: number }>();
    for (const k of new Set([...pets.keys(), ...pending.keys(), ...visits.keys()])) {
      map.set(k, { confirmed: pets.get(k)?.size ?? 0, pending: pending.get(k) ?? 0, visits: visits.get(k) ?? 0 });
    }
    return map;
  }, [bookings]);

  /** Plain-words summary of a day, shown as a tooltip. */
  const dayTitle = (d: Date): string => {
    const k = fmt(d);
    if (closedDays.has(k)) return 'Приём закрыт';
    const i = dayInfo.get(k);
    const c = i?.confirmed ?? 0;
    const p = i?.pending ?? 0;
    const v = i?.visits ?? 0;
    const free = Math.max(0, maxCapacity - c);
    return [
      `Передержка: подтверждено ${c} из ${maxCapacity}`,
      free > 0 ? `свободно мест: ${free}` : 'мест нет',
      p > 0 ? `заявок ждут ответа: ${p}` : '',
      v > 0 ? `визитов на дому: ${v}` : '',
    ].filter(Boolean).join(', ');
  };

  // Days closed by an admin (day off, holiday) in the loaded month.
  const closedDays = useMemo(() => {
    const set = new Set<string>();
    for (const r of blocked) {
      try {
        for (const d of eachDayOfInterval({ start: parseISO(r.start_date), end: parseISO(r.end_date) })) {
          set.add(fmt(d));
        }
      } catch {
        continue;
      }
    }
    return set;
  }, [blocked]);

  // Bookings active on the selected day.
  const dayBookings = useMemo(() => {
    if (!selectedDay) return [];
    const k = fmt(selectedDay);
    return bookings.filter((b) => b.start_date <= k && b.end_date >= k);
  }, [bookings, selectedDay]);

  const refresh = () => loadMonth(month);

  // Save just the note on a frozen/past booking (PATCH with notes only — the
  // server rejects any other field once the stay has ended).
  const saveNote = async (id: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/bookings/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: noteDraft }),
      });
      if (res.ok) {
        setNoteEditId(null);
        refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  const openCreate = (day: Date) => {
    setEditingId(null);
    setError('');
    setClientMode('new');
    setClientQuery('');
    setClientResults([]);
    setChosen(null);
    // Viewing a past day is fine, but a NEW booking can't be back-dated:
    // clamp a past click to today (server enforces this too).
    const start = fmt(day) < todayStr ? todayStr : fmt(day);
    setForm({ ...emptyForm, startDate: start, endDate: start });
    setShowForm(true);
  };

  const pickClient = (c: ClientResult) => {
    setChosen(c);
    setClientResults([]);
    setForm((f) => ({
      ...f,
      fullName: c.fullName,
      phone: c.phone,
      petName: c.pets.length === 1 ? c.pets[0].name : '',
      petBreed: c.pets.length === 1 ? c.pets[0].breed || '' : '',
    }));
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

  const unreachableText = (id: string) => {
    const b = bookings.find((x) => x.id === id);
    const contact = [b?.profiles?.phone, b?.profiles?.telegram_username ? `@${b.profiles.telegram_username.replace(/^@/, '')}` : null]
      .filter(Boolean)
      .join(', ');
    return `Клиент не получил уведомление в Telegram (не привязан)${contact ? `, контакты: ${contact}` : ''}.`;
  };
  const waitingText = (n: number) =>
    `На эти дни мест больше нет, а ждут ответа ещё заявок: ${n}. Список отправлен в Telegram, отклоните их или согласуйте другие даты.`;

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
      const notes: string[] = [];
      if (editingId && data.clientNotified === false) {
        notes.push(`${unreachableText(editingId)} Новые даты сообщите ему сами.`);
      }
      if (data.waitingOnFullDays > 0) notes.push(waitingText(data.waitingOnFullDays));
      setNotice(notes.join(' '));
      setShowForm(false);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (id: string, status: string, reason?: string) => {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`/api/admin/bookings/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reason ? { status, reason } : { status }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ошибка');
      const notes: string[] = [];
      if (data.clientNotified === false) notes.push(`${unreachableText(id)} Сообщите ему сами.`);
      if (data.waitingOnFullDays > 0) notes.push(waitingText(data.waitingOnFullDays));
      setNotice(notes.join(' '));
      setReasonFor(null);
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
              setFocusId(null);
            }}
            locale={ru}
            showOutsideDays
            modifiers={{
              // One color per day, by priority: closed (grey) > full with
              // confirmed bookings (red) > confirmed with free places (green) >
              // only requests waiting (amber). Requests never take a place
              // (migration 024); the badges show the numbers.
              closed: (d) => closedDays.has(fmt(d)),
              full: (d) => {
                const i = dayInfo.get(fmt(d));
                return !!i && i.confirmed >= maxCapacity && !closedDays.has(fmt(d));
              },
              confirmed: (d) => {
                const i = dayInfo.get(fmt(d));
                return !!i && i.confirmed > 0 && i.confirmed < maxCapacity && !closedDays.has(fmt(d));
              },
              requests: (d) => {
                const i = dayInfo.get(fmt(d));
                return !!i && i.confirmed === 0 && i.pending > 0 && !closedDays.has(fmt(d));
              },
            }}
            modifiersClassNames={{
              closed: 'bg-gray-300 text-gray-700 font-bold',
              full: 'bg-red-200 text-red-800 font-bold',
              confirmed: 'bg-green-200 text-green-800 font-bold',
              requests: 'bg-amber-100 text-amber-900 font-bold',
            }}
            components={{
              DayButton(props) {
                const { day, modifiers, children, ...rest } = props;
                void modifiers;
                void children;
                const info = dayInfo.get(fmt(day.date));
                const isFull = !!info && info.confirmed >= maxCapacity;
                return (
                  <button {...rest} title={dayTitle(day.date)} className={`${rest.className ?? ''} flex-col gap-0.5`}>
                    <span className="leading-none">{day.date.getDate()}</span>
                    {/* Under the date: confirmed dogs of capacity ("2/3") and
                        requests waiting for an answer (amber). */}
                    {info && (info.confirmed > 0 || info.pending > 0 || info.visits > 0) && (
                      <span className="flex gap-0.5 leading-none">
                        {info.confirmed > 0 && (
                          <span className={`px-1 rounded-full text-white text-[9px] font-bold ${isFull ? 'bg-red-600' : 'bg-green-600'}`}>
                            {info.confirmed}/{maxCapacity}
                          </span>
                        )}
                        {info.pending > 0 && (
                          <span className="px-1 rounded-full bg-amber-400 text-amber-950 text-[9px] font-bold">
                            {info.pending}
                          </span>
                        )}
                        {/* Home visits: separate counter, they take no place. */}
                        {info.visits > 0 && (
                          <span className="px-1 rounded-full bg-sky-500 text-white text-[9px] font-bold">
                            🏠{info.visits}
                          </span>
                        )}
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
              day_button: 'h-12 w-10 sm:w-12 mx-auto rounded-xl hover:bg-orange-50 inline-flex items-center justify-center text-gray-900 font-medium',
              today: 'font-bold',
              selected: 'ring-2 ring-orange-400 rounded-xl',
              outside: 'text-gray-300 opacity-50',
            }}
          />
        </div>

        {/* Legend */}
        <div className="mt-3 space-y-2 text-xs text-gray-600">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-2"><span className="w-4 h-4 rounded bg-amber-100 border border-amber-300" /> только заявки, ждут ответа</span>
            <span className="inline-flex items-center gap-2"><span className="w-4 h-4 rounded bg-green-200" /> подтверждено, места ещё есть</span>
            <span className="inline-flex items-center gap-2"><span className="w-4 h-4 rounded bg-red-200" /> подтверждено, мест нет</span>
            <span className="inline-flex items-center gap-2"><span className="w-4 h-4 rounded bg-gray-300" /> приём закрыт</span>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1">
              <span className="px-1 rounded-full bg-green-600 text-white font-bold text-[10px]">2/{maxCapacity}</span>
              подтверждено собак из {maxCapacity} мест
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="px-1.5 rounded-full bg-amber-400 text-amber-950 font-bold text-[10px]">1</span>
              заявок ждут ответа (место не занимают)
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="px-1 rounded-full bg-sky-500 text-white font-bold text-[10px]">🏠1</span>
              визиты к клиенту домой (места не занимают)
            </span>
          </div>
          <p className="text-gray-400">Наведите на день, чтобы увидеть подробности.</p>
        </div>

        <BlockedDatesPanel
          blocked={blocked}
          selectedDay={selectedDay}
          today={todayStr}
          onChanged={() => loadMonth(month)}
        />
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
            {notice && (
              <div className="mb-3 p-3 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-800 flex gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="flex-1">{notice}</span>
                <button type="button" onClick={() => setNotice('')} className="text-amber-600">
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Create / edit form */}
            {showForm && (
              <div className="mb-4 p-4 border border-orange-100 rounded-2xl bg-orange-50/40 space-y-2">
                <p className="text-sm font-semibold text-gray-800">
                  {editingId ? 'Изменить бронь' : 'Новая бронь'}
                </p>
                {!editingId && (
                  <div className="space-y-2">
                    {/* Existing client / new client toggle */}
                    <div className="flex gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => { setClientMode('existing'); setChosen(null); }}
                        className={`px-3 py-1.5 rounded-lg ${clientMode === 'existing' ? 'bg-orange-500 text-white' : 'bg-gray-100 text-gray-600'}`}
                      >
                        Из базы
                      </button>
                      <button
                        type="button"
                        onClick={() => { setClientMode('new'); setChosen(null); }}
                        className={`px-3 py-1.5 rounded-lg ${clientMode === 'new' ? 'bg-orange-500 text-white' : 'bg-gray-100 text-gray-600'}`}
                      >
                        Новый клиент
                      </button>
                    </div>

                    {clientMode === 'existing' ? (
                      <div className="space-y-2">
                        {!chosen && (
                          <div className="relative">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                            <input
                              className="input"
                              style={{ paddingLeft: '2.25rem' }}
                              placeholder="Поиск: имя или телефон"
                              value={clientQuery}
                              onChange={(e) => setClientQuery(e.target.value)}
                            />
                            {clientResults.length > 0 && (
                              <ul className="absolute z-20 left-0 right-0 mt-1 bg-white border border-gray-100 rounded-xl shadow-lg max-h-48 overflow-auto">
                                {clientResults.map((c) => (
                                  <li key={c.id}>
                                    <button
                                      type="button"
                                      onClick={() => pickClient(c)}
                                      className="w-full text-left px-3 py-2 hover:bg-orange-50 text-sm"
                                    >
                                      <span className="font-medium text-gray-800">{c.fullName}</span>
                                      <span className="text-gray-400"> · {c.phone}</span>
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}

                        {chosen && (
                          <div className="text-sm">
                            <div className="flex items-center justify-between">
                              <p className="text-gray-800">
                                <b>{chosen.fullName}</b> · {chosen.phone}
                              </p>
                              <button
                                type="button"
                                onClick={() => { setChosen(null); setClientQuery(''); }}
                                className="text-xs text-gray-400 hover:text-gray-600"
                              >
                                сменить
                              </button>
                            </div>
                            <p className="text-xs text-gray-500 mt-2 mb-1">Питомец:</p>
                            <div className="flex flex-wrap gap-1.5">
                              {chosen.pets.map((pt, i) => (
                                <button
                                  key={i}
                                  type="button"
                                  onClick={() => setForm((f) => ({ ...f, petName: pt.name, petBreed: pt.breed || '' }))}
                                  className={`px-2.5 py-1 rounded-lg text-xs border ${form.petName === pt.name ? 'border-orange-400 bg-orange-50 text-orange-700' : 'border-gray-200 text-gray-600'}`}
                                >
                                  🐾 {pt.name}{pt.breed ? ` · ${pt.breed}` : ''}
                                </button>
                              ))}
                              <button
                                type="button"
                                onClick={() => setForm((f) => ({ ...f, petName: '', petBreed: '' }))}
                                className="px-2.5 py-1 rounded-lg text-xs border border-dashed border-gray-300 text-gray-500"
                              >
                                + новый
                              </button>
                            </div>
                            {!chosen.pets.some((pt) => pt.name === form.petName) && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
                                <input className="input" placeholder="Кличка" value={form.petName}
                                  onChange={(e) => setForm((f) => ({ ...f, petName: e.target.value }))} />
                                <input className="input" placeholder="Порода" value={form.petBreed}
                                  onChange={(e) => setForm((f) => ({ ...f, petBreed: e.target.value }))} />
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    ) : (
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
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="text-xs text-gray-500">Заезд
                    <input type="date" className="input" value={form.startDate}
                      min={editingId ? undefined : todayStr}
                      onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))} />
                  </label>
                  <label className="text-xs text-gray-500">Выезд
                    <input type="date" className="input" value={form.endDate}
                      min={editingId ? undefined : (form.startDate || todayStr)}
                      onChange={(e) => setForm((f) => ({ ...f, endDate: e.target.value }))} />
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <select className="input" value={form.serviceType}
                    onChange={(e) => setForm((f) => ({ ...f, serviceType: e.target.value as ServiceType }))}>
                    <option value="hotel">Передержка</option>
                    <option value="daycare">Присмотр у вас дома</option>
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
                  // Past stay (checkout already passed) is frozen history.
                  const locked = completed || b.end_date < todayStr;
                  return (
                    <li
                      key={b.id}
                      id={`booking-${b.id}`}
                      className={`border rounded-2xl p-4 ${b.id === focusId ? 'border-orange-400 ring-2 ring-orange-200' : 'border-gray-100'}`}
                    >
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
                        <span className="inline-flex items-center gap-1"><PawPrint className="w-3 h-3" />{b.pets?.name || '-'}{b.pets?.breed ? ` · ${b.pets.breed}` : ''}</span>
                      </div>
                      <p className="text-xs text-gray-500 mt-1">
                        {format(parseISO(b.start_date), 'dd.MM.yyyy')} - {format(parseISO(b.end_date), 'dd.MM.yyyy')} ·{' '}
                        {(b.service_types && b.service_types.length > 0 ? b.service_types : [b.service_type])
                          .map((s) => SERVICE_LABELS[s as ServiceType] || s)
                          .join(', ')}
                      </p>
                      {b.visit_slots && b.visit_slots.length > 0 && (
                        <p className="text-xs text-sky-700 mt-1">
                          🏠 Визиты: {b.visit_slots.map((v) => `${v.start}-${v.end}`).join(', ')}
                          {b.hours_per_day ? ` (${String(b.hours_per_day).replace('.', ',')} ч/день)` : ''}
                        </p>
                      )}
                      {b.notes && <p className="text-xs text-gray-400 mt-1">💬 {b.notes}</p>}

                      {/* Actions */}
                      <div className="flex flex-wrap gap-2 mt-3">
                        {locked ? (
                          noteEditId === b.id ? (
                            <div className="w-full space-y-2">
                              <textarea className="input w-full" rows={2} value={noteDraft}
                                onChange={(e) => setNoteDraft(e.target.value)} placeholder="Заметка" />
                              <div className="flex gap-2">
                                <button type="button" disabled={busy} onClick={() => saveNote(b.id)}
                                  className="inline-flex items-center gap-1 px-3 py-2 text-xs text-sage-700 bg-sage-50 hover:bg-sage-100 rounded-lg">
                                  <Check className="w-3.5 h-3.5" /> Сохранить
                                </button>
                                <button type="button" disabled={busy} onClick={() => setNoteEditId(null)}
                                  className="inline-flex items-center gap-1 px-3 py-2 text-xs text-gray-600 bg-gray-50 hover:bg-gray-100 rounded-lg">
                                  Отмена
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between w-full">
                              <span className="text-xs text-gray-400">
                                {completed ? 'Завершено' : 'Прошедший заказ'}, только просмотр
                              </span>
                              <button type="button" disabled={busy}
                                onClick={() => { setNoteEditId(b.id); setNoteDraft(b.notes || ''); }}
                                className="inline-flex items-center gap-1 px-3 py-2 text-xs text-gray-600 bg-gray-50 hover:bg-gray-100 rounded-lg">
                                <Pencil className="w-3.5 h-3.5" /> Заметка
                              </button>
                            </div>
                          )
                        ) : (
                          <>
                            {b.status === 'pending' && (
                              <button type="button" disabled={busy} onClick={() => setStatus(b.id, 'confirmed')}
                                className="inline-flex items-center gap-1 px-3 py-2 text-xs text-sage-700 bg-sage-50 hover:bg-sage-100 rounded-lg">
                                <Check className="w-3.5 h-3.5" /> Подтвердить
                              </button>
                            )}
                            {reasonFor?.id === b.id ? (
                              <div className="w-full space-y-2 p-3 rounded-xl bg-red-50/50 border border-red-100">
                                <p className="text-xs font-medium text-gray-700">
                                  Причина (клиент увидит её в кабинете и в Telegram)
                                </p>
                                {Object.entries(REJECT_REASONS).map(([code, text]) => (
                                  <label key={code} className="flex items-start gap-2 text-xs text-gray-700">
                                    <input type="radio" name={`reason-${b.id}`} checked={reasonChoice === code}
                                      onChange={() => setReasonChoice(code)} className="mt-0.5" />
                                    {text}
                                  </label>
                                ))}
                                <label className="flex items-start gap-2 text-xs text-gray-700">
                                  <input type="radio" name={`reason-${b.id}`} checked={reasonChoice === 'custom'}
                                    onChange={() => setReasonChoice('custom')} className="mt-0.5" />
                                  Своя причина
                                </label>
                                {reasonChoice === 'custom' && (
                                  <textarea className="input w-full" rows={2} maxLength={MAX_STATUS_REASON}
                                    value={reasonText} onChange={(e) => setReasonText(e.target.value)}
                                    placeholder="Коротко, это увидит клиент" />
                                )}
                                <label className="flex items-start gap-2 text-xs text-gray-700">
                                  <input type="radio" name={`reason-${b.id}`} checked={reasonChoice === 'none'}
                                    onChange={() => setReasonChoice('none')} className="mt-0.5" />
                                  Без причины
                                </label>
                                <div className="flex gap-2 pt-1">
                                  <button type="button"
                                    disabled={busy || (reasonChoice === 'custom' && !reasonText.trim())}
                                    onClick={() =>
                                      setStatus(
                                        b.id,
                                        reasonFor.status,
                                        reasonChoice === 'none'
                                          ? undefined
                                          : reasonChoice === 'custom'
                                          ? reasonText.trim()
                                          : (REJECT_REASONS as Record<string, string>)[reasonChoice]
                                      )
                                    }
                                    className="inline-flex items-center gap-1 px-3 py-2 text-xs text-white bg-red-500 hover:bg-red-600 rounded-lg disabled:opacity-50">
                                    {reasonFor.status === 'rejected' ? 'Отклонить' : 'Отменить бронь'}
                                  </button>
                                  <button type="button" onClick={() => setReasonFor(null)}
                                    className="px-3 py-2 text-xs text-gray-600 bg-gray-50 hover:bg-gray-100 rounded-lg">
                                    Назад
                                  </button>
                                </div>
                              </div>
                            ) : null}
                            {b.status === 'pending' && reasonFor?.id !== b.id && (
                              <button type="button" disabled={busy}
                                onClick={() => { setReasonFor({ id: b.id, status: 'rejected' }); setReasonChoice('ns'); setReasonText(''); }}
                                className="inline-flex items-center gap-1 px-3 py-2 text-xs text-red-600 bg-red-50 hover:bg-red-100 rounded-lg">
                                <X className="w-3.5 h-3.5" /> Отклонить
                              </button>
                            )}
                            {b.status === 'confirmed' && reasonFor?.id !== b.id && (
                              <button type="button" disabled={busy}
                                onClick={() => { setReasonFor({ id: b.id, status: 'cancelled' }); setReasonChoice('custom'); setReasonText(''); }}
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
