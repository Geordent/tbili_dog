'use client';

// ============================================
// ClientsTable — clients list with search; account access actions per client
// ============================================

import { useState, useMemo } from 'react';
import { format, parseISO } from 'date-fns';
import {
  Search,
  ChevronDown,
  Phone,
  Send,
  Mail,
  PawPrint,
  Calendar,
  ShieldCheck,
  CalendarDays,
  Clock,
} from 'lucide-react';
import { Link } from '@/i18n/routing';
import ClientAccessPanel from './ClientAccessPanel';

export interface ClientPet {
  name: string;
  breed: string | null;
}

export interface ClientBooking {
  id: string;
  startDate: string;
  endDate: string;
  service: string;
  status: string;
  total: number;
}

export interface ClientRow {
  id: string;
  fullName: string | null;
  phone: string | null;
  telegram: string | null;
  email: string;
  /** Has a login account (auth user); guests from booking forms do not. */
  hasAccount: boolean;
  emailConfirmed: boolean;
  createdAt: string | null;
  isAdmin: boolean;
  pets: ClientPet[];
  bookings: ClientBooking[];
}

const SERVICE_LABELS: Record<string, string> = {
  hotel: 'Передержка',
  daycare: 'Присмотр у вас дома',
  grooming: 'Груминг',
};

const STATUS_LABELS: Record<string, string> = {
  pending: '⏳ Ожидает',
  confirmed: '✅ Подтверждено',
  rejected: '❌ Отклонено',
  cancelled: '🚫 Отменено',
  completed: '✔️ Завершено',
};

/** Requests still waiting for the admin's answer (shown right in the row). */
export function pendingCount(c: Pick<ClientRow, 'bookings'>): number {
  return c.bookings.filter((b) => b.status === 'pending').length;
}

function fmtDate(value: string | null): string {
  if (!value) return '-';
  try {
    return format(parseISO(value), 'dd.MM.yyyy');
  } catch {
    return value;
  }
}

export default function ClientsTable({
  clients,
  capped = false,
  limit,
  selfProfileId,
}: {
  clients: ClientRow[];
  capped?: boolean;
  limit?: number;
  selfProfileId?: string;
}) {
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [onlyPending, setOnlyPending] = useState(false);
  const waitingTotal = useMemo(() => clients.filter((c) => pendingCount(c) > 0).length, [clients]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return clients.filter(
      (c) =>
        (!onlyPending || pendingCount(c) > 0) &&
        (!q ||
          [c.fullName, c.phone, c.email, c.telegram]
            .filter(Boolean)
            .some((v) => (v as string).toLowerCase().includes(q)))
    );
  }, [clients, query, onlyPending]);

  return (
    <div>
      {/* Search */}
      <div className="relative mb-4">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Поиск по имени, телефону, email или Telegram"
          className="w-full pl-10 pr-3 py-2.5 border border-gray-200 rounded-xl focus:ring-2 focus:ring-orange-300 outline-none"
        />
      </div>

      {waitingTotal > 0 && (
        <button
          type="button"
          onClick={() => setOnlyPending((v) => !v)}
          aria-pressed={onlyPending}
          className={`mb-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-semibold border transition-colors ${
            onlyPending
              ? 'bg-amber-500 border-amber-500 text-white'
              : 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
          }`}
        >
          <Clock className="w-4 h-4" />
          Ждут подтверждения ({waitingTotal})
        </button>
      )}

      <p className="text-xs text-gray-400 mb-4">
        Клиентов: {filtered.length}
        {(query || onlyPending) && ` из ${clients.length}`}
        {capped && !query && (
          <span className="text-gray-400">
            {' '}
            · показаны последние {limit ?? clients.length}
          </span>
        )}
      </p>

      {filtered.length === 0 ? (
        <div className="bg-white rounded-2xl shadow-sm p-8 text-center text-gray-400">
          Ничего не найдено
        </div>
      ) : (
        <ul className="space-y-3">
          {filtered.map((c) => {
            const isOpen = expandedId === c.id;
            const waiting = pendingCount(c);
            return (
              <li key={c.id} className="bg-white rounded-2xl shadow-sm overflow-hidden">
                {/* Summary row */}
                <button
                  type="button"
                  onClick={() => setExpandedId(isOpen ? null : c.id)}
                  className="w-full flex items-center justify-between gap-3 p-4 text-left hover:bg-orange-50/40 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-gray-900 truncate flex items-center gap-2">
                      {c.fullName || 'Без имени'}
                      {c.isAdmin && (
                        <span className="inline-flex items-center gap-1 text-xs text-orange-600">
                          <ShieldCheck className="w-3.5 h-3.5" /> админ
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-gray-500 truncate">
                      {c.phone || 'телефон не указан'}
                      {c.email ? ` · ${c.email}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 sm:gap-4 shrink-0">
                    {waiting > 0 && (
                      <span
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-xs font-semibold whitespace-nowrap"
                        title="Есть заявки, которые ждут подтверждения"
                      >
                        ⏳ ждёт: {waiting}
                      </span>
                    )}
                    <div className="hidden sm:flex items-center gap-4 text-xs text-gray-500">
                      <span className="flex items-center gap-1">
                        <PawPrint className="w-3.5 h-3.5" /> {c.pets.length}
                      </span>
                      <span className={`flex items-center gap-1 ${waiting > 0 ? 'text-amber-600 font-semibold' : ''}`}>
                        <Calendar className="w-3.5 h-3.5" /> {c.bookings.length}
                      </span>
                    </div>
                    <ChevronDown
                      className={`w-5 h-5 text-gray-400 transition-transform ${isOpen ? 'rotate-180' : ''}`}
                    />
                  </div>
                </button>

                {/* Details */}
                {isOpen && (
                  <div className="px-4 pb-4 pt-1 border-t border-gray-100 space-y-4">
                    {/* Contacts */}
                    <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-gray-600 pt-3">
                      {c.phone && (
                        <span className="flex items-center gap-2">
                          <Phone className="w-4 h-4 text-gray-400" /> {c.phone}
                        </span>
                      )}
                      {c.telegram && (
                        <span className="flex items-center gap-2">
                          <Send className="w-4 h-4 text-gray-400" /> @{c.telegram.replace(/^@/, '')}
                        </span>
                      )}
                      {c.email && (
                        <span className="flex items-center gap-2">
                          <Mail className="w-4 h-4 text-gray-400" /> {c.email}
                        </span>
                      )}
                      <span className="flex items-center gap-2 text-gray-400">
                        Регистрация: {fmtDate(c.createdAt)}
                      </span>
                    </div>

                    {/* Login account: new password / confirm email / delete */}
                    {c.hasAccount ? (
                      <ClientAccessPanel
                        profileId={c.id}
                        emailConfirmed={c.emailConfirmed}
                        bookingsCount={c.bookings.length}
                        canDelete={!c.isAdmin && c.id !== selfProfileId}
                        deleteBlockedReason={
                          c.id === selfProfileId
                            ? 'Это ваш аккаунт'
                            : c.isAdmin
                              ? 'Администратора удалить нельзя, сначала снимите роль'
                              : undefined
                        }
                      />
                    ) : (
                      <p className="text-xs text-gray-400">
                        Гостевой клиент, аккаунта для входа нет (оставлял заявку без регистрации).
                      </p>
                    )}

                    {/* Pets */}
                    <div>
                      <p className="text-xs font-semibold text-gray-500 mb-2">Питомцы</p>
                      {c.pets.length === 0 ? (
                        <p className="text-sm text-gray-400">Нет питомцев</p>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {c.pets.map((p, i) => (
                            <span
                              key={i}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-gray-50 rounded-lg text-sm text-gray-700"
                            >
                              <PawPrint className="w-3.5 h-3.5 text-orange-400" />
                              {p.name}
                              {p.breed ? <span className="text-gray-400">· {p.breed}</span> : null}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Bookings */}
                    <div>
                      <p className="text-xs font-semibold text-gray-500 mb-2">
                        История броней ({c.bookings.length})
                      </p>
                      {c.bookings.length === 0 ? (
                        <p className="text-sm text-gray-400">Броней нет</p>
                      ) : (
                        <ul className="space-y-2">
                          {c.bookings.map((b) => {
                            const row = (
                              <>
                                <span className="text-gray-700">
                                  {fmtDate(b.startDate)} - {fmtDate(b.endDate)}
                                </span>
                                <span className="text-gray-500">
                                  {SERVICE_LABELS[b.service] || b.service}
                                </span>
                                <span className="text-gray-500">
                                  {STATUS_LABELS[b.status] || b.status}
                                </span>
                                <span className="font-medium text-gray-800">{b.total} GEL</span>
                              </>
                            );
                            // The calendar lists pending / confirmed / completed
                            // bookings only, so cancelled and rejected ones stay
                            // plain rows.
                            const inCalendar = ['pending', 'confirmed', 'completed'].includes(b.status);
                            return (
                              <li key={b.id}>
                                {inCalendar ? (
                                  <Link
                                    href={`/admin/bookings?date=${b.startDate}&booking=${b.id}`}
                                    title="Открыть в календаре"
                                    className="flex flex-wrap items-center justify-between gap-2 text-sm border border-gray-100 rounded-lg px-3 py-2 hover:border-orange-300 hover:bg-orange-50/50 transition-colors"
                                  >
                                    {row}
                                    <CalendarDays className="w-4 h-4 text-orange-500" />
                                  </Link>
                                ) : (
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm border border-gray-100 rounded-lg px-3 py-2">
                                    {row}
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
