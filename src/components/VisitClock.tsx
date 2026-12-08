'use client';

// ============================================
// Visit times for "Присмотр у вас дома" on a round watch face.
// AM shows 09:00-13:00 (12 belongs to the first half), PM shows 13:00-20:00.
// Tap the start time, then the end time (30-minute steps); a visit is drawn
// as an arc. A started visit survives switching AM / PM, so 11:00-14:00 works.
// Rules: docs/specs/home-visits.md, src/lib/visit-slots.ts.
// ============================================

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { X, Sun as SunIcon, Moon, Minus, Plus, RotateCcw } from 'lucide-react';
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
/** Rounded to 0.01: server (Node) and browser trig can differ in the last
 *  digits, which broke hydration of the SVG attributes. */
const r2 = (n: number) => Math.round(n * 100) / 100;

function pointAt(min: number, r: number) {
  const a = angleOf(min);
  return { x: r2(C + r * Math.sin(a)), y: r2(C - r * Math.cos(a)) };
}
function arcPath(s: number, e: number, r: number): string {
  const p1 = pointAt(s, r);
  const p2 = pointAt(e, r);
  const large = e - s > 360 ? 1 : 0;
  return `M ${p1.x} ${p1.y} A ${r} ${r} 0 ${large} 1 ${p2.x} ${p2.y}`;
}

function Sun({ x, y, r }: { x: number; y: number; r: number }) {
  return (
    <g aria-hidden="true">
      {Array.from({ length: 8 }, (_, i) => {
        const a = (i / 8) * 2 * Math.PI;
        return (
          <line
            key={i}
            x1={r2(x + Math.cos(a) * (r + 3))}
            y1={r2(y + Math.sin(a) * (r + 3))}
            x2={r2(x + Math.cos(a) * (r + 7))}
            y2={r2(y + Math.sin(a) * (r + 7))}
            stroke="#F59E0B"
            strokeWidth={2}
            strokeLinecap="round"
          />
        );
      })}
      <circle cx={x} cy={y} r={r} fill="#FBBF24" />
    </g>
  );
}

function Star({ x, y, r }: { x: number; y: number; r: number }) {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const a = (i / 10) * 2 * Math.PI - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r / 2.3;
    return `${r2(x + Math.cos(a) * rr)},${r2(y + Math.sin(a) * rr)}`;
  }).join(' ');
  return <polygon points={pts} fill="#F59E0B" fillOpacity={0.85} aria-hidden="true" />;
}

export default function VisitClock({
  value,
  onChange,
  minHours,
  minVisitMinutes = 60,
  locale,
}: {
  value: VisitSlot[];
  onChange: (slots: VisitSlot[]) => void;
  minHours: number;
  /** Minimum length of one visit (minutes), from /admin. */
  minVisitMinutes?: number;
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

  const svgRef = useRef<SVGSVGElement>(null);
  // Dragging an end of a visit arc: which visit and which end.
  const [drag, setDrag] = useState<{ i: number; end: 's' | 'e' } | null>(null);

  const errorText = (code: string) =>
    code === 'short' ? t('err.shortN', { hours: formatHours(minVisitMinutes / 60, locale) }) : t(`err.${code}`);

  /**
   * Move one end of visit i to minute m. Applied only if all rules still hold
   * (working hours, min length, 2 h gap); returns the error code otherwise.
   */
  const moveEnd = (i: number, end: 's' | 'e', m: number): string | null => {
    const next = ranges.map((r, j) => (j !== i ? r : end === 's' ? { s: m, e: r.e } : { s: r.s, e: m }));
    const r = validateSlots(
      next.map((x) => ({ start: fromMinutes(x.s), end: fromMinutes(x.e) })),
      minVisitMinutes
    );
    if (!r.ok) return r.error;
    onChange(r.slots);
    return null;
  };

  /** Clock position under the pointer -> minutes of the day in the current half (or null). */
  const minutesAtPointer = (clientX: number, clientY: number): number | null => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return null;
    const pt = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    let a = Math.atan2(pt.x - C, -(pt.y - C)); // 0 at 12 o'clock, clockwise
    if (a < 0) a += 2 * Math.PI;
    const k = Math.round((a / (2 * Math.PI)) * 24) % 24;
    return positionToMinutes(k, half);
  };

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
    const r = validateSlots(next, minVisitMinutes);
    if (!r.ok) {
      setError(errorText(r.error));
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
              half === h
                ? h === 'am'
                  ? 'border-amber-400 bg-amber-50 text-amber-800'
                  : 'border-indigo-300 bg-gradient-to-r from-orange-50 to-indigo-100 text-indigo-800'
                : 'border-gray-100 bg-gray-50 text-gray-500'
            }`}
          >
            {h === 'am' ? <SunIcon className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            {h === 'am' ? 'AM' : 'PM'}
            <span className="text-xs font-normal">
              {h === 'am' ? '9:00-13:00' : '13:00-20:00'}
            </span>
          </button>
        ))}
      </div>
      <p className="text-center text-xs text-gray-500 mb-1">{t(half === 'am' ? 'firstHalf' : 'secondHalf')}</p>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        className="w-full max-w-[300px] mx-auto block select-none"
        role="group"
        aria-label={t('timeTitle')}
        style={drag ? { touchAction: 'none' } : undefined}
        onPointerMove={(e) => {
          if (!drag) return;
          const m = minutesAtPointer(e.clientX, e.clientY);
          if (m === null) return;
          const cur = ranges[drag.i];
          if (!cur || (drag.end === 's' ? cur.s : cur.e) === m) return;
          moveEnd(drag.i, drag.end, m); // invalid positions are simply ignored while dragging
        }}
        onPointerUp={() => setDrag(null)}
        onPointerCancel={() => setDrag(null)}
      >
        <defs>
          {/* AM: warm morning face */}
          <radialGradient id="vc-am" cx="50%" cy="40%" r="65%">
            <stop offset="0%" stopColor="#FFFDF5" />
            <stop offset="100%" stopColor="#FEF3C7" />
          </radialGradient>
          {/* PM: bright near 1 o'clock (13:00), soft dusk near 8 (20:00); never night */}
          <linearGradient id="vc-pm" x1="0.8" y1="0.05" x2="0.15" y2="0.9">
            <stop offset="0%" stopColor="#FFFBEB" />
            <stop offset="40%" stopColor="#FFEDD5" />
            <stop offset="72%" stopColor="#FBCFE8" />
            <stop offset="100%" stopColor="#C7D2FE" />
          </linearGradient>
          <mask id="vc-moon">
            <rect x="0" y="0" width={SIZE} height={SIZE} fill="white" />
            <circle cx={0} cy={0} r={10} fill="black" transform={`translate(${pointAt(19 * 60 + 30, 50).x + 6}, ${pointAt(19 * 60 + 30, 50).y - 4})`} />
          </mask>
        </defs>

        {/* face */}
        <circle
          cx={C}
          cy={C}
          r={C - 4}
          fill={half === 'am' ? 'url(#vc-am)' : 'url(#vc-pm)'}
          className={half === 'am' ? 'stroke-amber-300' : 'stroke-indigo-200'}
          strokeWidth={4}
        />

        {/* sun / moon and stars */}
        {half === 'am' ? (
          <Sun x={C} y={C - 46} r={11} />
        ) : (
          <>
            <Sun x={pointAt(14 * 60, 48).x} y={pointAt(14 * 60, 48).y} r={8} />
            <circle
              cx={pointAt(19 * 60 + 30, 50).x}
              cy={pointAt(19 * 60 + 30, 50).y}
              r={12}
              fill="#FBBF24"
              mask="url(#vc-moon)"
            />
            <Star x={pointAt(18 * 60 + 30, 62).x} y={pointAt(18 * 60 + 30, 62).y} r={4} />
            <Star x={pointAt(20 * 60 + 30, 34).x} y={pointAt(20 * 60 + 30, 34).y} r={3} />
            <Star x={pointAt(17 * 60 + 45, 40).x} y={pointAt(17 * 60 + 45, 40).y} r={2.5} />
          </>
        )}

        <circle cx={C} cy={C} r={R_ARC} className="fill-none stroke-white" strokeOpacity={0.7} strokeWidth={16} />

        {/* visits in this half */}
        {ranges.map((r, i) => {
          const s = Math.max(r.s, v.from);
          const e = Math.min(r.e, v.to);
          if (e <= s) return null;
          return <path key={i} d={arcPath(s, e, R_ARC)} className="fill-none stroke-orange-400" strokeWidth={16} strokeLinecap="round" />;
        })}

        {/* drag handles on the visit ends (only those inside this half) */}
        {ranges.flatMap((r, i) =>
          (['s', 'e'] as const)
            .filter((end) => {
              const m = end === 's' ? r.s : r.e;
              return m >= v.from && m <= v.to;
            })
            .map((end) => {
              const m = end === 's' ? r.s : r.e;
              const p = pointAt(m, R_ARC);
              const active = drag?.i === i && drag.end === end;
              return (
                <g key={`${i}${end}`}>
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={active ? 13 : 11}
                    className="fill-white stroke-orange-600 cursor-grab"
                    strokeWidth={4}
                    style={{ touchAction: 'none' }}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      setError('');
                      setPendingStart(null);
                      svgRef.current?.setPointerCapture(e.pointerId);
                      setDrag({ i, end });
                    }}
                  />
                  {/* bigger invisible grip for fingers */}
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={20}
                    className="fill-transparent cursor-grab"
                    style={{ touchAction: 'none' }}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      setError('');
                      setPendingStart(null);
                      svgRef.current?.setPointerCapture(e.pointerId);
                      setDrag({ i, end });
                    }}
                  />
                </g>
              );
            })
        )}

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
        {pendingStart === null
          ? t('clockHintN', { hours: formatHours(minVisitMinutes / 60, locale) })
          : t('pickEnd', { time: fromMinutes(pendingStart) })}
      </p>
      {error && <p className="text-center text-xs text-red-600 mt-1">{error}</p>}
      <div className="flex justify-center gap-2 mt-2">
        {pendingStart !== null && (
          <button
            type="button"
            onClick={() => setPendingStart(null)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs text-gray-600 bg-gray-100 hover:bg-gray-200"
          >
            <X className="w-3.5 h-3.5" /> {t('cancelPick')}
          </button>
        )}
        {value.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setPendingStart(null);
              setError('');
              onChange([]);
            }}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs text-gray-600 bg-gray-100 hover:bg-gray-200"
          >
            <RotateCcw className="w-3.5 h-3.5" /> {t('resetAll')}
          </button>
        )}
      </div>
      {value.length > 0 && <p className="text-center text-xs text-gray-400 mt-1">{t('dragHint')}</p>}

      {value.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {ranges.map((r, i) => {
            const h = (r.e - r.s) / 60;
            // Shift one end by +-30 minutes; refused moves show why.
            const step = (end: 's' | 'e', delta: number) => {
              setError('');
              const err = moveEnd(i, end, (end === 's' ? r.s : r.e) + delta);
              if (err) setError(errorText(err));
            };
            const stepBtn = (end: 's' | 'e', delta: number) => (
              <button
                type="button"
                onClick={() => step(end, delta)}
                aria-label={`${end === 's' ? t('startLabel') : t('endLabel')} ${delta > 0 ? '+' : '-'}30`}
                className="w-7 h-7 inline-flex items-center justify-center rounded-lg bg-white border border-orange-200 text-orange-600 hover:bg-orange-100"
              >
                {delta > 0 ? <Plus className="w-3.5 h-3.5" /> : <Minus className="w-3.5 h-3.5" />}
              </button>
            );
            return (
              <li key={i} className="px-3 py-2 rounded-xl bg-orange-50 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-gray-800 font-medium">
                    {fromMinutes(r.s)} - {fromMinutes(r.e)}
                    <span className="text-gray-500 font-normal"> · {formatHours(h, locale)} {locale === 'en' ? 'h' : locale === 'ru' ? 'ч' : 'სთ'}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setError('');
                      onChange(ranges.filter((_, j) => j !== i).map((x) => ({ start: fromMinutes(x.s), end: fromMinutes(x.e) })));
                    }}
                    title={t('remove')}
                    aria-label={t('remove')}
                    className="p-1 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600">
                  <span className="inline-flex items-center gap-1">
                    {t('startLabel')} {stepBtn('s', -30)} {stepBtn('s', 30)}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    {t('endLabel')} {stepBtn('e', -30)} {stepBtn('e', 30)}
                  </span>
                </div>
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
