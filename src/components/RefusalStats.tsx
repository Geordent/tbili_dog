// The /admin/stats report: refusals by month, most refused days, latest ones.
// Rows come from booking_refusals (migration 028), see src/lib/refusals.ts.

import {
  REFUSAL_LABELS,
  SERVICE_LABELS,
  summarizeRefusals,
  type RefusalReason,
  type RefusalRow,
} from '@/lib/refusals';

const MONTHS_RU = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const monthLabel = (m: string) => `${MONTHS_RU[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const ddmm = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
const ddmmyy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(2, 4)}`;
const REASONS: RefusalReason[] = ['no_spots', 'visit_taken', 'closed'];
// Short column headers so the table fits a phone.
const SHORT: Record<RefusalReason, string> = { no_spots: 'Нет мест', visit_taken: 'Присмотр занят', closed: 'День закрыт' };

export default function RefusalStats({ rows, failed }: { rows: RefusalRow[]; failed: boolean }) {
  const summary = summarizeRefusals(rows);
  const recent = rows.slice(0, 20);
  const error = failed;
  return (
    <>
    {error ? (
      <div className="p-4 rounded-2xl bg-red-50 text-sm text-red-700">
        Не удалось загрузить статистику. Если это первый запуск, проверьте, что миграция 028 применена.
      </div>
    ) : summary.total === 0 ? (
      <div className="p-6 rounded-3xl bg-white shadow-xl text-gray-600">Отказов пока не было.</div>
    ) : (
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-3">
          <div className="p-5 rounded-3xl bg-white shadow-xl">
            <p className="text-sm text-gray-500">Отказов за год</p>
            <p className="text-3xl font-bold text-gray-900">{summary.total}</p>
          </div>
          <div className="p-5 rounded-3xl bg-white shadow-xl">
            <p className="text-sm text-gray-500">Разных людей</p>
            <p className="text-3xl font-bold text-gray-900">{summary.people}</p>
          </div>
        </div>

        <section className="p-5 rounded-3xl bg-white shadow-xl overflow-x-auto">
          <h2 className="font-bold text-gray-900 mb-1">По месяцам</h2>
          <p className="text-xs text-gray-500 mb-3">«Нет мест» на передержке, «Присмотр занят» другим клиентом, «День закрыт» вами</p>
          <table className="w-full text-xs sm:text-sm">
            <thead>
              <tr className="text-left text-gray-500">
                <th className="py-2 pr-3 font-medium">Месяц</th>
                {REASONS.map((r) => (
                  <th key={r} className="py-2 px-2 font-medium text-right">
                    {SHORT[r]}
                  </th>
                ))}
                <th className="py-2 px-2 font-medium text-right">Всего</th>
                <th className="py-2 pl-2 font-medium text-right">Людей</th>
              </tr>
            </thead>
            <tbody>
              {summary.months.map((m) => (
                <tr key={m.month} className="border-t border-gray-100">
                  <td className="py-2 pr-3 text-gray-900 whitespace-nowrap">{monthLabel(m.month)}</td>
                  {REASONS.map((r) => (
                    <td key={r} className="py-2 px-2 text-right tabular-nums">
                      {m.byReason[r] || <span className="text-gray-300">0</span>}
                    </td>
                  ))}
                  <td className="py-2 px-2 text-right font-semibold tabular-nums">{m.total}</td>
                  <td className="py-2 pl-2 text-right tabular-nums">{m.people}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {summary.topDays.length > 0 && (
          <section className="p-5 rounded-3xl bg-white shadow-xl">
            <h2 className="font-bold text-gray-900 mb-1">Самые востребованные дни</h2>
            <p className="text-xs text-gray-500 mb-3">На какие дни чаще всего приходили заявки, которые пришлось отклонить</p>
            <ul className="flex flex-wrap gap-2">
              {summary.topDays.map((d) => (
                <li key={d.day} className="px-3 py-1.5 rounded-xl bg-orange-50 text-sm text-gray-800">
                  {ddmmyy(d.day)} <span className="font-semibold text-orange-700">· {d.count}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="p-5 rounded-3xl bg-white shadow-xl">
          <h2 className="font-bold text-gray-900 mb-3">Последние отказы</h2>
          <ul className="divide-y divide-gray-100 text-sm">
            {recent.map((r, i) => (
              <li key={i} className="py-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                <span className="text-gray-900">
                  {SERVICE_LABELS[r.service]} на {ddmm(r.start_date)}
                  {r.end_date !== r.start_date ? `-${ddmm(r.end_date)}` : ''}
                </span>
                <span className="text-gray-500">
                  {REFUSAL_LABELS[r.reason]} · {ddmmyy(r.created_at.slice(0, 10))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    )}
    </>
  );
}
