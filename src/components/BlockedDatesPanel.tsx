'use client';

// ============================================
// Closed days panel (admin /admin/bookings)
// Lets an admin close a range of days for everyone (day off, holiday) and
// reopen it. Closed days are greyed out here and unavailable on the site.
// Existing bookings inside a newly closed range are kept (a warning is shown).
// ============================================

import { useState } from 'react';
import { Ban, Loader2, Lock, Unlock } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { ru } from 'date-fns/locale';
import type { BlockedRange } from '@/lib/blocked-dates';

interface Props {
  /** Closed ranges that overlap the month shown in the calendar. */
  blocked: BlockedRange[];
  /** Day picked in the calendar (pre-fills the form), if any. */
  selectedDay: Date | null;
  /** Today in Tbilisi, YYYY-MM-DD (earliest day that can be closed). */
  today: string;
  /** Reload the calendar after a change. */
  onChanged: () => void;
}

const fmtDay = (iso: string) => format(parseISO(iso), 'd MMM', { locale: ru });

export function rangeLabel(r: { start_date: string; end_date: string }) {
  return r.start_date === r.end_date ? fmtDay(r.start_date) : `${fmtDay(r.start_date)} – ${fmtDay(r.end_date)}`;
}

export default function BlockedDatesPanel({ blocked, selectedDay, today, onChanged }: Props) {
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const openForm = () => {
    const base = selectedDay ? format(selectedDay, 'yyyy-MM-dd') : today;
    setStart(base < today ? today : base);
    setEnd(base < today ? today : base);
    setReason('');
    setError('');
    setNotice('');
    setOpen(true);
  };

  const submit = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/admin/blocked-dates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ start_date: start, end_date: end || start, reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Не удалось закрыть даты');
        return;
      }
      setOpen(false);
      if (data.existingBookings > 0) {
        setNotice(
          `Даты закрыты. Внутри уже есть броней: ${data.existingBookings}. Они сохранены, новые заявки на эти дни принимать не будем.`
        );
      }
      onChanged();
    } catch {
      setError('Нет связи с сервером');
    } finally {
      setBusy(false);
    }
  };

  const reopen = async (id: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`/api/admin/blocked-dates/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Не удалось открыть даты');
        return;
      }
      onChanged();
    } catch {
      setError('Нет связи с сервером');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 pt-4 border-t border-gray-100">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-semibold text-gray-900 inline-flex items-center gap-1.5">
          <Ban className="w-4 h-4 text-gray-500" /> Закрытые даты
        </h3>
        {!open && (
          <button
            type="button"
            onClick={openForm}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-800"
          >
            <Lock className="w-3.5 h-3.5" /> Закрыть даты
          </button>
        )}
      </div>

      {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
      {notice && <p className="mb-2 p-2 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">{notice}</p>}

      {open && (
        <div className="mb-3 p-3 rounded-2xl bg-gray-50 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-gray-500">С
              <input type="date" className="input w-full" min={today} value={start}
                onChange={(e) => { setStart(e.target.value); if (!end || end < e.target.value) setEnd(e.target.value); }} />
            </label>
            <label className="text-xs text-gray-500">По (включительно)
              <input type="date" className="input w-full" min={start || today} value={end}
                onChange={(e) => setEnd(e.target.value)} />
            </label>
          </div>
          <input className="input w-full" maxLength={200} placeholder="Причина (видите только вы), например выходной"
            value={reason} onChange={(e) => setReason(e.target.value)} />
          <p className="text-xs text-gray-500">
            Закрываются все услуги. Клиенты не смогут выбрать эти дни на сайте. Уже созданные брони не меняются.
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={submit} disabled={busy || !start}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-gray-800 hover:bg-gray-900 disabled:opacity-50 text-white text-sm font-medium rounded-xl">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />} Закрыть
            </button>
            <button type="button" onClick={() => setOpen(false)}
              className="px-3 py-2 text-sm text-gray-600 hover:text-gray-900">Отмена</button>
          </div>
        </div>
      )}

      {blocked.length === 0 ? (
        <p className="text-xs text-gray-400">В этом месяце закрытых дат нет.</p>
      ) : (
        <ul className="space-y-1.5">
          {blocked.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-2 text-sm bg-gray-50 rounded-xl px-3 py-2">
              <span className="text-gray-800">
                <span className="font-medium">{rangeLabel(r)}</span>
                {r.reason && <span className="text-gray-500"> · {r.reason}</span>}
              </span>
              <button type="button" onClick={() => reopen(r.id)} disabled={busy}
                className="inline-flex items-center gap-1 text-xs font-medium text-orange-600 hover:text-orange-700 disabled:opacity-50">
                <Unlock className="w-3.5 h-3.5" /> Открыть
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
