'use client';

// ============================================
// Visit times for "Присмотр у вас дома" on a round watch face.
// AM shows 09:00-13:00 (12 belongs to the first half), PM shows 13:00-20:00.
// Tap the start time, then the end time (30-minute steps); a visit is drawn
// as an arc. A started visit survives switching AM / PM, so 11:00-14:00 works.
// Rules: docs/specs/home-visits.md, src/lib/visit-slots.ts.
// ============================================

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { X, Sunrise, Moon } from 'lucide-react';
import {
  type VisitSlot,
  DAY_START_MIN,
  DAY_END_MIN,
  NOON_SPLIT_MIN,
  MAX_VISITS_PER_DAY,
  fromMinutes,
  toMinutes,
  validateSlots,
  formatHours,
} from '@/lib/visit-slots';

type Half = 'am' | 'pm';
const VIEW: Record<Half, { from: number; to: number }> = {
  am: { from: DAY_START_MIN, to: NOON_SPLIT_MIN },
  pm: { from: NOON_SPLIT_MIN, to: DAY_END_MIN },
};

const SIZE = 300;
const C = SIZE / 2;
const R_POINTS = 118; // hour numbers / half-hour dots
const R_ARC = 88; // visit arcs

/** Minutes of the day for clock position k (0..23, k/2 = hour on a 12-hour face) in a half. */
function positionToMinutes(k: number, half: Half): number | null {
  const h12 = k / 2; // 0 = "12"
  let m: number;
  if (half === 'am') m = h12 >= 9 ? h12 * 60 : (12 + h12) * 60; // 9..11:30 or 12:00..
  else m = (12 + h12) * 60; // 12:00.. 23:30
  const v = VIEW[half];
  return m >= v.from && m <= v.to ? m : null;
}

function angleOf(min: number): number {
  return (((min / 60) % 12) / 12) * 2 * Math.PI;
}
function pointAt(min: number, r: number) {
  const a = angleOf(min);
  return { x: C + r * Math.sin(a), y: C - r * Math.cos(a) };
}
function arcPath(s: number, e: number, r: number): string {
  const p1 = pointAt(s, r);
  const p2 = pointAt(e, r);
  const large = e - s > 360 ? 1 : 0;
  return `M ${p1.x} ${p1.y} A ${r} ${r} 0 ${large} 1 ${p2.x} ${p2.y}`;
}

export default function VisitClock({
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
  const [half, setHalf] = useState<Half>('am');
  const [pendingStart, setPendingStart] = useState<number | null>(null);
  const [error, setError] = useState('');

  const ranges = value
    .map((s) => ({ s: toMinutes(s.start) ?? 0, e: toMinutes(s.end) ?? 0 }))
    .sort((a, b) => a.s - b.s);
  const totalHours = ranges.reduce((sum, r) => sum + (r.e - r.s) / 60, 0);

  const pick = (m: number) => {
    setError('');
    if (pendingStart === null) {
      if (value.length >= MAX_VISITS_PER_DAY) {
        setError(t('tooMany'));
        return;
      }
      if (m >= DAY_END_MIN) return; // 20:00 can only be an end
      setPendingStart(m);
      return;
    }
    if (m === pendingStart) {
      setPendingStart(null); // tap again = cancel
      return;
    }
    const s = Math.min(pendingStart, m);
    const e = Math.max(pendingStart, m);
    setPendingStart(null);
    const next = [...value, { start: fromMinutes(s), end: fromMinutes(e) }];
    const r = validateSlots(next);
    if (!r.ok) {
      setError(t(`err.${r.error}`));
      return;
    }
    onChange(r.slots);
  };

  const v = VIEW[half];
  const positions = Array.from({ length: 24 }, (_, k) => ({ k, m: positionToMinutes(k, half) }));

  return (
    <div>
      {/* AM / PM switch */}
      <div className="flex justify-center gap-2 mb-2">
        {(['am', 'pm'] as Half[]).map((h) => (
          <button
            key={h}
            type="button"
            onClick={() => setHalf(h)}
            aria-pressed={half === h}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold border-2 transition-colors ${
              half === h ? 'border-orange-500 bg-orange-50 text-orange-700' : 'border-gray-100 bg-gray-50 text-gray-500'
            }`}
          >
            {h === 'am' ? <Sunrise className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            {h === 'am' ? 'AM' : 'PM'}
            <span className="text-xs font-normal">
              {h === 'am' ? '9:00-13:00' : '13:00-20:00'}
            </span>
          </button>
        ))}
      </div>
      <p className="text-center text-xs text-gray-500 mb-1">{t(half === 'am' ? 'firstHalf' : 'secondHalf')}</p>

      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="w-full max-w-[300px] mx-auto block select-none" role="group" aria-label={t('timeTitle')}>
        {/* face */}
        <circle cx={C} cy={C} r={C - 4} className="fill-white stroke-orange-200" strokeWidth={4} />
        <circle cx={C} cy={C} r={R_ARC} className="fill-none stroke-gray-100" strokeWidth={16} />

        {/* visits in this half */}
        {ranges.map((r, i) => {
          const s = Math.max(r.s, v.from);
          const e = Math.min(r.e, v.to);
          if (e <= s) return null;
          return <path key={i} d={arcPath(s, e, R_ARC)} className="fill-none stroke-orange-400" strokeWidth={16} strokeLinecap="round" />;
        })}

        {/* hand to a started visit */}
        {pendingStart !== null && (
          <line
            x1={C}
            y1={C}
            x2={pointAt(pendingStart, R_POINTS - 22).x}
            y2={pointAt(pendingStart, R_POINTS - 22).y}
            className="stroke-orange-500"
            strokeWidth={3}
            strokeLinecap="round"
          />
        )}
        <circle cx={C} cy={C} r={5} className="fill-orange-500" />

        {/* hour numbers and half-hour dots */}
        {positions.map(({ k, m }) => {
          const p = pointAt(k * 30, R_POINTS);
          const hourLabel = k === 0 ? 12 : k / 2;
          const enabled = m !== null;
          const isStart = enabled && m === pendingStart;
          const inside = enabled && ranges.some((r) => m! >= r.s && m! <= r.e);
          const full = k % 2 === 0;
          return (
            <g
              key={k}
              onClick={enabled ? () => pick(m!) : undefined}
              className={enabled ? 'cursor-pointer' : 'cursor-default'}
              role={enabled ? 'button' : undefined}
              aria-label={enabled ? fromMinutes(m!) : undefined}
            >
              {/* larger invisible touch target */}
              <circle cx={p.x} cy={p.y} r={full ? 18 : 12} className="fill-transparent" />
              {full ? (
                <>
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={16}
                    className={isStart ? 'fill-orange-500' : inside ? 'fill-orange-100' : enabled ? 'fill-orange-50' : 'fill-transparent'}
                  />
                  <text
                    x={p.x}
                    y={p.y}
                    textAnchor="middle"
                    dominantBaseline="central"
                    className={`text-[17px] font-bold ${isStart ? 'fill-white' : enabled ? 'fill-gray-900' : 'fill-gray-300'}`}
                  >
                    {hourLabel}
                  </text>
                </>
              ) : (
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={isStart ? 7 : 4}
                  className={isStart ? 'fill-orange-500' : inside ? 'fill-orange-400' : enabled ? 'fill-gray-400' : 'fill-gray-200'}
                />
              )}
            </g>
          );
        })}
      </svg>

      <p className="text-center text-xs text-gray-500 mt-1">
        {pendingStart === null ? t('clockHint') : t('pickEnd', { time: fromMinutes(pendingStart) })}
      </p>
      {error && <p className="text-center text-xs text-red-600 mt-1">{error}</p>}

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
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    onChange(value.filter((_, j) => j !== i));
                  }}
                  title={t('remove')}
                  aria-label={t('remove')}
                  className="p-1 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50"
                >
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
