'use client';

// ============================================
// Visit times for "Присмотр у вас дома": a day timeline instead of a clock
// (a 12-hour dial makes 8 am and 8 pm look the same). Two halves of the day:
// first 06-12, second 12-24 (two lines); each cell is 30 minutes.
// Tap the start cell, then the end cell -> one visit. Visits are listed
// below with a remove button; hours per day = sum of the visits.
// ============================================

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Sunrise, Moon, X } from 'lucide-react';
import {
  type VisitSlot,
  MAX_VISITS_PER_DAY,
  SLOT_STEP_MIN,
  fromMinutes,
  toMinutes,
  validateSlots,
  formatHours,
} from '@/lib/visit-slots';

// Two halves of the day (like AM / PM). Each line = 6 hours = 12 cells; the
// second half is two lines under one heading.
const HALVES = [
  { key: 'firstHalf', lines: [6 * 60], icon: Sunrise },
  { key: 'secondHalf', lines: [12 * 60, 18 * 60], icon: Moon },
] as const;
const CELLS_PER_ROW = 12; // 6 hours x 2

export default function VisitPlanner({
  value,
  onChange,
  minHours,
  locale,
}: {
  value: VisitSlot[];
  onChange: (slots: VisitSlot[]) => void;
  minHours: number;
  locale: 'ru' | 'en' | 'ka';
}) {
  const t = useTranslations('visits');
  const [pendingStart, setPendingStart] = useState<number | null>(null);
  const [error, setError] = useState('');

  const ranges = value
    .map((s) => ({ s: toMinutes(s.start) ?? 0, e: toMinutes(s.end) ?? 0 }))
    .sort((a, b) => a.s - b.s);
  const inVisit = (m: number) => ranges.some((r) => m >= r.s && m < r.e);
  const hours = validateSlots(value);
  const totalHours = hours.ok ? hours.hours : ranges.reduce((sum, r) => sum + (r.e - r.s) / 60, 0);

  const onCell = (m: number) => {
    setError('');
    if (pendingStart === null) {
      if (inVisit(m)) return; // already part of a visit; remove it from the list below
      if (value.length >= MAX_VISITS_PER_DAY) {
        setError(t('tooMany'));
        return;
      }
      setPendingStart(m);
      return;
    }
    const s = Math.min(pendingStart, m);
    const e = Math.max(pendingStart, m) + SLOT_STEP_MIN;
    setPendingStart(null);
    if (ranges.some((r) => s < r.e && r.s < e)) {
      setError(t('overlap'));
      return;
    }
    onChange([...value, { start: fromMinutes(s), end: fromMinutes(e) }].sort((a, b) => a.start.localeCompare(b.start)));
  };

  const remove = (i: number) => {
    setError('');
    onChange(value.filter((_, j) => j !== i));
  };

  return (
    <div>
      <p className="text-xs text-gray-500 mb-3">{pendingStart === null ? t('timeHint') : t('pickStart')}</p>

      <div className="space-y-3">
        {HALVES.map((half) => {
          const Icon = half.icon;
          return (
            <div key={half.key}>
              <div className="flex items-center gap-1.5 text-xs font-medium text-gray-600 mb-1">
                <Icon className="w-3.5 h-3.5 text-orange-400" />
                {t(half.key)}
              </div>
              {half.lines.map((from) => (
              <div key={from} className="mb-1.5">
              {/* hour labels */}
              <div className="grid grid-cols-12 text-[10px] text-gray-400 mb-0.5">
                {Array.from({ length: CELLS_PER_ROW }, (_, i) => (
                  <span key={i} className="leading-none">
                    {i % 2 === 0 ? (from + i * SLOT_STEP_MIN) / 60 : ''}
                  </span>
                ))}
              </div>
              <div className="grid grid-cols-12 gap-0.5">
                {Array.from({ length: CELLS_PER_ROW }, (_, i) => {
                  const m = from + i * SLOT_STEP_MIN;
                  const selected = inVisit(m);
                  const isStart = pendingStart === m;
                  return (
                    <button
                      key={i}
                      type="button"
                      onClick={() => onCell(m)}
                      aria-label={`${fromMinutes(m)}-${fromMinutes(m + SLOT_STEP_MIN)}`}
                      title={`${fromMinutes(m)}-${fromMinutes(m + SLOT_STEP_MIN)}`}
                      className={`h-8 rounded-md border transition-colors ${
                        isStart
                          ? 'bg-orange-500 border-orange-600 animate-pulse'
                          : selected
                            ? 'bg-orange-400 border-orange-500'
                            : 'bg-gray-50 border-gray-200 hover:bg-orange-100'
                      } ${i % 2 === 0 ? '' : 'ml-px'}`}
                    />
                  );
                })}
              </div>
              </div>
              ))}
            </div>
          );
        })}
      </div>

      {error && <p className="text-xs text-red-600 mt-2">{error}</p>}

      {value.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {value.map((s, i) => {
            const h = ((toMinutes(s.end) ?? 0) - (toMinutes(s.start) ?? 0)) / 60;
            return (
              <li key={`${s.start}-${s.end}`} className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-orange-50 text-sm">
                <span className="text-gray-800 font-medium">
                  {s.start} - {s.end}
                  <span className="text-gray-500 font-normal"> · {formatHours(h, locale)} {locale === 'en' ? 'h' : locale === 'ru' ? 'ч' : 'სთ'}</span>
                </span>
                <button type="button" onClick={() => remove(i)} title={t('remove')} aria-label={t('remove')} className="p-1 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50">
                  <X className="w-4 h-4" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-semibold text-gray-900">{t('perDay', { hours: formatHours(totalHours, locale) })}</span>
        {totalHours < minHours && (
          <span className="text-xs text-amber-700">{t('minHours', { hours: formatHours(minHours, locale) })}</span>
        )}
      </div>
    </div>
  );
}
