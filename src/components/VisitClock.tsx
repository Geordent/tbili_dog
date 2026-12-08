'use client';

// ============================================
// Visit times for "Присмотр у вас дома" on a pocket-watch face.
//
// Working hours 09:00-20:00 are 11 hours, so they fit on ONE 12-hour dial
// with no AM / PM switch: the 9 is 09:00, then clockwise through 12 to the 8,
// which is 20:00. Only the sector between 8 and 9 is closed (night).
// The ring inside the numerals is the sky: morning at 9, daylight around
// noon, sunset after 6 and night with the moon and stars at 8.
//
// How it is used:
// - tap a free time on the dial: a visit of the minimum length appears there
//   (a tap next to an existing visit stretches that visit instead);
// - drag a dot to move the start or the end, drag the arc to move the visit;
// - the same with the - / + buttons under the watch (30-minute steps).
// The two hands point at the start and the end of the selected visit.
// Rules: docs/specs/home-visits.md, src/lib/visit-slots.ts.
// ============================================

import { useId, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { useTranslations } from 'next-intl';
import { X, Minus, Plus, RotateCcw } from 'lucide-react';
import {
  type VisitSlot,
  type SlotsError,
  DAY_START_MIN,
  DAY_END_MIN,
  MAX_VISITS_PER_DAY,
  SLOT_STEP_MIN,
  fromMinutes,
  toMinutes,
  validateSlots,
  formatHours,
} from '@/lib/visit-slots';

// ---------- geometry (SVG user units) ----------
const VW = 320;
const VH = 372;
const CX = 160;
const CY = 214;
const R_CASE = 152; // outer edge of the case
const R_DIAL = 136; // enamel dial
const R_NUM = 112; // hour numerals
const R_24 = 92; // small 13..20 numerals
const R_SKY = 74; // sky ring / visit arcs / handles
const SKY_W = 20;
const HIT_INNER = 56; // tap zone: from here to the dial edge

const STEEL = '#22344F'; // blued-steel hands
const INK = '#2B2118'; // numerals
const ARC = '#F97316'; // visits (brand orange)

const rad = (deg: number) => (deg * Math.PI) / 180;
// Rounded: Math.sin / cos differ in the last digit between Node and browsers,
// which would make the server HTML and the client render disagree (hydration).
const r2 = (n: number) => Math.round(n * 100) / 100;
const polar = (deg: number, r: number) => ({ x: r2(CX + r * Math.sin(rad(deg))), y: r2(CY - r * Math.cos(rad(deg))) });
/** Dial angle of a time: 270 (the 9) for 09:00 up to 600 (the 8) for 20:00, never wraps. */
const degOf = (min: number) => 270 + (min - DAY_START_MIN) / 2;
const snap = (m: number) => Math.round(m / SLOT_STEP_MIN) * SLOT_STEP_MIN;
const clamp = (m: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, m));

/** Time under a point of the dial (snapped to the 30-minute grid); null in the closed sector between 8 and 9. */
function minutesAt(x: number, y: number): number | null {
  const deg = (Math.atan2(x - CX, -(y - CY)) * 180) / Math.PI;
  const h12 = (((deg % 360) + 360) % 360) / 30; // 0..12, 0 = the 12
  let m: number;
  if (h12 >= 9) m = h12 * 60; // 9..12 -> 09:00..12:00
  else if (h12 <= 8) m = (12 + h12) * 60; // 12..8 -> 12:00..20:00
  else return null;
  return clamp(snap(m), DAY_START_MIN, DAY_END_MIN);
}

function arcPath(s: number, e: number, r: number): string {
  const p1 = polar(degOf(s), r);
  const p2 = polar(degOf(e), r);
  return `M ${p1.x} ${p1.y} A ${r} ${r} 0 ${(e - s) / 2 > 180 ? 1 : 0} 1 ${p2.x} ${p2.y}`;
}

function sectorPath(deg0: number, deg1: number, r0: number, r1: number): string {
  const a = polar(deg0, r1);
  const b = polar(deg1, r1);
  const c = polar(deg1, r0);
  const d = polar(deg0, r0);
  return `M ${a.x} ${a.y} A ${r1} ${r1} 0 0 1 ${b.x} ${b.y} L ${c.x} ${c.y} A ${r0} ${r0} 0 0 0 ${d.x} ${d.y} Z`;
}

// ---------- sky ring: colour by time of day ----------
// u = minutes after 09:00 around the dial (0..720); 660..720 is the closed night sector.
const SKY_STOPS: [number, string][] = [
  [0, '#F6C7AE'], // dawn
  [40, '#FCE6C6'],
  [100, '#D9EDFA'],
  [240, '#B3DDF6'], // midday
  [390, '#C4E4F3'],
  [470, '#FAD9A0'], // golden hour
  [535, '#F2A488'], // sunset
  [580, '#9A7AB6'],
  [625, '#3D4180'], // dusk
  [660, '#1F2553'], // 20:00, night
  [690, '#151B40'],
  [712, '#4A4A85'],
  [720, '#F6C7AE'], // back to dawn at the 9
];
function mix(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `rgb(${pa.map((v, i) => Math.round(v + (pb[i] - v) * t)).join(',')})`;
}
function skyColor(u: number): string {
  for (let i = 1; i < SKY_STOPS.length; i++) {
    const [u1, c1] = SKY_STOPS[i];
    const [u0, c0] = SKY_STOPS[i - 1];
    if (u <= u1) return mix(c0, c1, (u - u0) / (u1 - u0));
  }
  return SKY_STOPS[0][1];
}
const SKY_SEGMENTS = Array.from({ length: 96 }, (_, i) => {
  const u0 = i * 7.5;
  const deg0 = 270 + u0 / 2;
  // a hair of overlap hides the seams between segments
  return { d: sectorPath(deg0, deg0 + 4, R_SKY - SKY_W / 2, R_SKY + SKY_W / 2), fill: skyColor(u0 + 3.75) };
});
const skyPoint = (u: number, dr = 0) => polar(270 + u / 2, R_SKY + dr);
// [u, radial offset, size]
const STARS: [number, number, number][] = [
  [588, 5, 0.7], [600, -5, 0.9], [613, 3, 1.2], [627, -3, 0.9], [639, 6, 0.8],
  [650, -6, 1.3], [664, 4, 1], [672, -6, 0.8], [703, -3, 0.9], [708, 6, 0.7],
];
const MOON = skyPoint(687);
const SUN = skyPoint(225);

type Drag = { mode: 'start' | 'end' | 'move'; idx: number; offset: number };

function Hand({ deg, len, width, animate, dim }: { deg: number; len: number; width: number; animate: boolean; dim: boolean }) {
  const eye = CY - len * 0.7; // the "Breguet" ring near the tip
  return (
    <g
      style={{
        transform: `rotate(${deg}deg)`,
        transformOrigin: `${CX}px ${CY}px`,
        transition: animate ? 'transform 0.35s cubic-bezier(.3,1.4,.5,1), opacity 0.3s' : 'opacity 0.3s',
        opacity: dim ? 0.28 : 1,
      }}
      pointerEvents="none"
    >
      {/* soft shadow under the hand */}
      <line x1={CX + 1.5} y1={CY + 14} x2={CX + 1.5} y2={CY - len + 2} stroke="#000" strokeOpacity={0.12} strokeWidth={width + 1} strokeLinecap="round" />
      <line x1={CX} y1={CY + 12} x2={CX} y2={eye + width * 1.7} stroke={STEEL} strokeWidth={width} strokeLinecap="round" />
      <circle cx={CX} cy={eye} r={width * 1.7} fill="none" stroke={STEEL} strokeWidth={width * 0.8} />
      <path d={`M ${CX - width * 0.55} ${eye - width * 1.7} L ${CX} ${CY - len} L ${CX + width * 0.55} ${eye - width * 1.7} Z`} fill={STEEL} />
    </g>
  );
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
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const id = (name: string) => `vw-${uid}-${name}`;
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState(false);
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState('');

  const ranges = value.map((s) => ({ s: toMinutes(s.start) ?? 0, e: toMinutes(s.end) ?? 0 }));
  const active = ranges.length === 0 ? -1 : Math.min(selected, ranges.length - 1);
  const totalHours = ranges.reduce((sum, r) => sum + (r.e - r.s) / 60, 0);
  const unit = t('hoursShort');

  const errorText = (code: SlotsError) =>
    code === 'short' ? t('err.shortN', { hours: formatHours(minVisitMinutes / 60, locale) }) : t(`err.${code}`);

  const check = (list: { s: number; e: number }[]) =>
    validateSlots(list.map((r) => ({ start: fromMinutes(r.s), end: fromMinutes(r.e) })), minVisitMinutes);

  /** Save a new list if the rules allow it; `focus` = start of the visit to keep selected. */
  const apply = (list: { s: number; e: number }[], focus: number, quiet = false): boolean => {
    const r = check(list);
    if (!r.ok) {
      if (!quiet) setError(errorText(r.error));
      return false;
    }
    setError('');
    setSelected(Math.max(0, r.slots.findIndex((s) => toMinutes(s.start) === focus)));
    onChange(r.slots);
    return true;
  };

  const withRange = (idx: number, s: number, e: number) => ranges.map((r, i) => (i === idx ? { s, e } : r));

  // ---------- tap on the dial ----------
  const tap = (m: number) => {
    const inside = ranges.findIndex((r) => m >= r.s && m <= r.e);
    if (inside >= 0) {
      setSelected(inside);
      setError('');
      return;
    }
    // a new visit of the minimum length (the first one covers the minimum order)
    if (ranges.length < MAX_VISITS_PER_DAY) {
      const len = Math.min(
        DAY_END_MIN - DAY_START_MIN,
        Math.max(minVisitMinutes, 60, ranges.length === 0 ? Math.ceil((minHours * 60) / SLOT_STEP_MIN) * SLOT_STEP_MIN : 0)
      );
      const s = clamp(m, DAY_START_MIN, DAY_END_MIN - len);
      if (apply([...ranges, { s, e: s + len }], s, true)) return;
    }
    // too close to a visit (or already two visits): stretch the nearest visit to this time
    let best = -1;
    let bestDist = Infinity;
    ranges.forEach((r, i) => {
      const d = m < r.s ? r.s - m : m - r.e;
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    });
    if (best < 0) return;
    const r = ranges[best];
    const next = m < r.s ? { s: m, e: r.e } : { s: r.s, e: m };
    if (!apply(withRange(best, next.s, next.e), next.s)) {
      if (ranges.length >= MAX_VISITS_PER_DAY) setError(t('tooMany'));
    }
  };

  // ---------- dragging the dots and the arc ----------
  const eventMinutes = (e: ReactPointerEvent): number | null => {
    const box = svgRef.current?.getBoundingClientRect();
    if (!box || box.width === 0) return null;
    return minutesAt(((e.clientX - box.left) / box.width) * VW, ((e.clientY - box.top) / box.height) * VH);
  };
  const dragStart = (e: ReactPointerEvent<SVGElement>, mode: Drag['mode'], idx: number) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const m = eventMinutes(e);
    drag.current = { mode, idx, offset: m === null ? 0 : m - ranges[idx].s };
    setDragging(true);
    setSelected(idx);
    setError('');
  };
  const dragMove = (e: ReactPointerEvent<SVGElement>) => {
    const d = drag.current;
    if (!d) return;
    const r = ranges[d.idx];
    if (!r) return;
    // in the closed sector a dot stops at its own end of the day; the arc just waits
    const m = eventMinutes(e) ?? (d.mode === 'start' ? DAY_START_MIN : d.mode === 'end' ? DAY_END_MIN : null);
    if (m === null) return;
    let s = r.s;
    let en = r.e;
    if (d.mode === 'start') s = clamp(m, DAY_START_MIN, r.e - minVisitMinutes);
    else if (d.mode === 'end') en = clamp(m, r.s + minVisitMinutes, DAY_END_MIN);
    else {
      s = clamp(m - d.offset, DAY_START_MIN, DAY_END_MIN - (r.e - r.s));
      en = s + (r.e - r.s);
    }
    if (s === r.s && en === r.e) return;
    apply(withRange(d.idx, s, en), s, true);
  };
  const dragEnd = () => {
    drag.current = null;
    setDragging(false);
  };
  const dragProps = (mode: Drag['mode'], idx: number) => ({
    onPointerDown: (e: ReactPointerEvent<SVGElement>) => dragStart(e, mode, idx),
    onPointerMove: dragMove,
    onPointerUp: dragEnd,
    onPointerCancel: dragEnd,
    style: { touchAction: 'none' as const, cursor: dragging ? 'grabbing' : 'grab' },
  });

  // ---------- - / + buttons ----------
  const stepped = (idx: number, edge: 'start' | 'end', delta: number) => {
    const r = ranges[idx];
    return edge === 'start' ? withRange(idx, r.s + delta, r.e) : withRange(idx, r.s, r.e + delta);
  };
  const canStep = (idx: number, edge: 'start' | 'end', delta: number) => check(stepped(idx, edge, delta)).ok;
  const step = (idx: number, edge: 'start' | 'end', delta: number) => {
    const next = stepped(idx, edge, delta);
    apply(next, next[idx].s);
  };

  const cur = active >= 0 ? ranges[active] : null;
  const times = Array.from({ length: (DAY_END_MIN - DAY_START_MIN) / SLOT_STEP_MIN + 1 }, (_, i) => DAY_START_MIN + i * SLOT_STEP_MIN);

  return (
    <div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VW} ${VH}`}
        className="w-full max-w-[330px] mx-auto block select-none"
        role="group"
        aria-label={t('dialLabel')}
      >
        <defs>
          <linearGradient id={id('gold')} x1="0.15" y1="0.05" x2="0.85" y2="0.95">
            <stop offset="0%" stopColor="#FBEBC0" />
            <stop offset="28%" stopColor="#D9B263" />
            <stop offset="55%" stopColor="#F3DC9E" />
            <stop offset="78%" stopColor="#B88A3C" />
            <stop offset="100%" stopColor="#8C6626" />
          </linearGradient>
          <linearGradient id={id('gold2')} x1="0.85" y1="0.95" x2="0.15" y2="0.05">
            <stop offset="0%" stopColor="#FBEBC0" />
            <stop offset="45%" stopColor="#C99B4A" />
            <stop offset="100%" stopColor="#8C6626" />
          </linearGradient>
          <radialGradient id={id('enamel')} cx="42%" cy="36%" r="75%">
            <stop offset="0%" stopColor="#FFFEF9" />
            <stop offset="70%" stopColor="#FBF4E2" />
            <stop offset="100%" stopColor="#EFE2C4" />
          </radialGradient>
          <radialGradient id={id('edge')} cx="50%" cy="50%" r="50%">
            <stop offset="88%" stopColor="#000" stopOpacity={0} />
            <stop offset="100%" stopColor="#5B4117" stopOpacity={0.22} />
          </radialGradient>
          <linearGradient id={id('glass')} x1="0.2" y1="0" x2="0.6" y2="0.8">
            <stop offset="0%" stopColor="#fff" stopOpacity={0.5} />
            <stop offset="100%" stopColor="#fff" stopOpacity={0} />
          </linearGradient>
          <filter id={id('shadow')} x="-20%" y="-20%" width="140%" height="150%">
            <feDropShadow dx="0" dy="5" stdDeviation="5" floodColor="#5B4117" floodOpacity="0.3" />
          </filter>
          <filter id={id('soft')} x="-50%" y="-50%" width="200%" height="200%">
            <feDropShadow dx="0" dy="1" stdDeviation="1.2" floodColor="#000" floodOpacity="0.35" />
          </filter>
        </defs>

        {/* ---------- pocket-watch case: bow, crown, bezel ---------- */}
        <g filter={`url(#${id('shadow')})`}>
          <circle cx={CX} cy={CY - R_CASE - 34} r={17} fill="none" stroke={`url(#${id('gold')})`} strokeWidth={6} />
          <circle cx={CX} cy={CY - R_CASE - 34} r={17} fill="none" stroke="#7A5820" strokeOpacity={0.35} strokeWidth={0.8} />
          <rect x={CX - 6} y={CY - R_CASE - 8} width={12} height={14} fill={`url(#${id('gold2')})`} />
          <rect x={CX - 14} y={CY - R_CASE - 24} width={28} height={17} rx={4} fill={`url(#${id('gold')})`} stroke="#7A5820" strokeOpacity={0.4} strokeWidth={0.8} />
          {[-9, -4.5, 0, 4.5, 9].map((dx) => (
            <line key={dx} x1={CX + dx} y1={CY - R_CASE - 22} x2={CX + dx} y2={CY - R_CASE - 9} stroke="#7A5820" strokeOpacity={0.45} strokeWidth={1} />
          ))}
          <circle cx={CX} cy={CY} r={R_CASE} fill={`url(#${id('gold')})`} />
        </g>
        <circle cx={CX} cy={CY} r={R_CASE - 0.5} fill="none" stroke="#7A5820" strokeOpacity={0.5} strokeWidth={1} />
        <circle cx={CX} cy={CY} r={R_CASE - 7} fill={`url(#${id('gold2')})`} />
        <circle cx={CX} cy={CY} r={R_DIAL + 3} fill={`url(#${id('gold')})`} />
        <circle cx={CX} cy={CY} r={R_DIAL + 0.6} fill="#6B4E1C" />

        {/* ---------- enamel dial ---------- */}
        <circle cx={CX} cy={CY} r={R_DIAL} fill={`url(#${id('enamel')})`} />
        <circle cx={CX} cy={CY} r={R_DIAL} fill={`url(#${id('edge')})`} />

        {/* minute track ("railroad") */}
        <circle cx={CX} cy={CY} r={R_DIAL - 3} fill="none" stroke={INK} strokeWidth={0.7} />
        <circle cx={CX} cy={CY} r={R_DIAL - 9} fill="none" stroke={INK} strokeWidth={0.7} />
        {Array.from({ length: 60 }, (_, i) => {
          const hour = i % 5 === 0;
          const a = polar(i * 6, R_DIAL - 3);
          const b = polar(i * 6, hour ? R_DIAL - 12 : R_DIAL - 9);
          return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={INK} strokeWidth={hour ? 2.2 : 0.7} />;
        })}

        {/* hour numerals, half-hour pips, small 13..20 */}
        {Array.from({ length: 12 }, (_, i) => {
          const h = i + 1;
          const p = polar(h * 30, R_NUM);
          const pip = polar(h * 30 + 15, R_NUM);
          const closed = h === 8; // the half hour after the 8 is the closed sector
          return (
            <g key={h} pointerEvents="none">
              <text
                x={p.x}
                y={r2(p.y + 0.5)}
                textAnchor="middle"
                dominantBaseline="central"
                fontFamily="Georgia, 'Times New Roman', serif"
                fontSize={h >= 10 ? 21 : 23}
                fontWeight={700}
                fill={INK}
              >
                {h}
              </text>
              {!closed && <path d={`M ${pip.x} ${r2(pip.y - 2.6)} L ${r2(pip.x + 2)} ${pip.y} L ${pip.x} ${r2(pip.y + 2.6)} L ${r2(pip.x - 2)} ${pip.y} Z`} fill={INK} fillOpacity={0.55} />}
            </g>
          );
        })}
        {Array.from({ length: 8 }, (_, i) => {
          const h = 13 + i;
          const p = polar((h - 12) * 30, R_24);
          return (
            <text
              key={h}
              x={p.x}
              y={p.y}
              textAnchor="middle"
              dominantBaseline="central"
              fontFamily="Georgia, 'Times New Roman', serif"
              fontSize={9}
              fontWeight={700}
              fill="#A8502A"
              pointerEvents="none"
            >
              {h}
            </text>
          );
        })}

        {/* ---------- sky ring: morning -> day -> sunset -> night ---------- */}
        <g pointerEvents="none">
          {SKY_SEGMENTS.map((s, i) => (
            <path key={i} d={s.d} fill={s.fill} />
          ))}
          {/* sun a little after noon */}
          {Array.from({ length: 8 }, (_, i) => {
            const a = rad(i * 45);
            return (
              <line
                key={i}
                x1={r2(SUN.x + Math.cos(a) * 5.6)}
                y1={r2(SUN.y + Math.sin(a) * 5.6)}
                x2={r2(SUN.x + Math.cos(a) * 8)}
                y2={r2(SUN.y + Math.sin(a) * 8)}
                stroke="#F5A524"
                strokeWidth={1.3}
                strokeLinecap="round"
              />
            );
          })}
          <circle cx={SUN.x} cy={SUN.y} r={4.2} fill="#FBC02D" stroke="#F5A524" strokeWidth={0.8} />
          {/* stars and the crescent moon in the night sector */}
          {STARS.map(([u, dr, size], i) => {
            const p = skyPoint(u, dr);
            const k = r2(size * 2.2);
            return (
              <path
                key={i}
                d={`M ${p.x} ${r2(p.y - k)} Q ${p.x} ${p.y} ${r2(p.x + k)} ${p.y} Q ${p.x} ${p.y} ${p.x} ${r2(p.y + k)} Q ${p.x} ${p.y} ${r2(p.x - k)} ${p.y} Q ${p.x} ${p.y} ${p.x} ${r2(p.y - k)} Z`}
                fill="#FFF7D6"
                fillOpacity={0.95}
              />
            );
          })}
          <circle cx={MOON.x} cy={MOON.y} r={6.3} fill="#FDE9A6" />
          <circle cx={r2(MOON.x + 3)} cy={r2(MOON.y - 2.2)} r={5.4} fill="#171D45" />
          {/* thin gold rims of the ring */}
          <circle cx={CX} cy={CY} r={R_SKY + SKY_W / 2} fill="none" stroke="#9C7430" strokeWidth={1} />
          <circle cx={CX} cy={CY} r={R_SKY - SKY_W / 2} fill="none" stroke="#9C7430" strokeWidth={1} />
        </g>

        {/* ---------- maker's name under the 12, hours window above the 6 ---------- */}
        <g pointerEvents="none" fontFamily="Georgia, 'Times New Roman', serif" textAnchor="middle" fill={INK}>
          <text x={CX} y={CY - 38} fontSize={11.5} fontStyle="italic" fontWeight={700} letterSpacing={0.6}>
            TbiliDog
          </text>
          <text x={CX} y={CY - 28.5} fontSize={5} letterSpacing={2.2} fillOpacity={0.75}>
            TBILISI
          </text>
          <rect x={CX - 23} y={CY + 26} width={46} height={19} rx={3} fill="#FFFEFA" stroke="#9C7430" strokeWidth={1.2} />
          <rect x={CX - 21.5} y={CY + 27.5} width={43} height={16} rx={2} fill="none" stroke="#000" strokeOpacity={0.12} strokeWidth={1} />
          <text x={CX} y={CY + 36} dominantBaseline="central" fontSize={11} fontWeight={700} fontFamily="inherit">
            {formatHours(totalHours, locale)} {unit}
          </text>
        </g>

        {/* ---------- tap zones: one per half hour ---------- */}
        {times.map((m) => (
          <path
            key={m}
            d={sectorPath(degOf(m) - 7.5, degOf(m) + 7.5, HIT_INNER, R_DIAL)}
            fill="transparent"
            className="cursor-pointer"
            role="button"
            aria-label={fromMinutes(m)}
            onClick={() => tap(m)}
          />
        ))}

        {/* ---------- visits ---------- */}
        {ranges.map((r, i) => (
          <g key={i} {...dragProps('move', i)}>
            <path d={arcPath(r.s, r.e, R_SKY)} fill="none" stroke="#fff" strokeWidth={SKY_W - 2} strokeLinecap="round" />
            <path
              d={arcPath(r.s, r.e, R_SKY)}
              fill="none"
              stroke={ARC}
              strokeOpacity={i === active ? 1 : 0.7}
              strokeWidth={SKY_W - 6}
              strokeLinecap="round"
            />
          </g>
        ))}

        {/* ---------- hands: start and end of the selected visit ---------- */}
        <Hand deg={cur ? degOf(cur.s) : 300} len={46} width={3.4} animate={!dragging} dim={!cur} />
        <Hand deg={cur ? degOf(cur.e) : 420} len={62} width={2.6} animate={!dragging} dim={!cur} />
        <circle cx={CX} cy={CY} r={5.5} fill={`url(#${id('gold')})`} stroke="#6B4E1C" strokeWidth={0.8} pointerEvents="none" />
        <circle cx={CX} cy={CY} r={1.6} fill={STEEL} pointerEvents="none" />

        {/* ---------- draggable dots ---------- */}
        {ranges.map((r, i) =>
          (['start', 'end'] as const).map((edge) => {
            const p = polar(degOf(edge === 'start' ? r.s : r.e), R_SKY);
            const on = i === active;
            return (
              <g
                key={`${i}-${edge}`}
                {...dragProps(edge, i)}
                role="slider"
                aria-label={`${t(edge)} ${fromMinutes(edge === 'start' ? r.s : r.e)}`}
                aria-valuemin={DAY_START_MIN}
                aria-valuemax={DAY_END_MIN}
                aria-valuenow={edge === 'start' ? r.s : r.e}
                aria-valuetext={fromMinutes(edge === 'start' ? r.s : r.e)}
              >
                <circle cx={p.x} cy={p.y} r={21} fill="transparent" />
                <circle cx={p.x} cy={p.y} r={on ? 11 : 8.5} fill="#fff" stroke={ARC} strokeWidth={on ? 3.2 : 2.4} filter={`url(#${id('soft')})`} />
                <circle cx={p.x} cy={p.y} r={on ? 3.6 : 2.6} fill={ARC} />
              </g>
            );
          })
        )}

        {/* glass highlight */}
        <path
          d={`M ${CX - 118} ${CY - 44} A 126 126 0 0 1 ${CX + 30} ${CY - 122} A 150 150 0 0 0 ${CX - 118} ${CY - 44} Z`}
          fill={`url(#${id('glass')})`}
          pointerEvents="none"
        />
      </svg>

      <p className="text-center text-xs text-gray-500 mt-2">
        {value.length === 0
          ? t('watchHint', { hours: formatHours(minVisitMinutes / 60, locale) })
          : value.length >= MAX_VISITS_PER_DAY
            ? t('watchHintFull')
            : t('watchHintEdit')}
      </p>
      {error && (
        <p className="text-center text-xs text-red-600 mt-1" role="alert">
          {error}
        </p>
      )}

      {value.length > 0 && (
        <ul className="mt-3 space-y-2">
          {ranges.map((r, i) => {
            const on = i === active;
            return (
              <li
                key={i}
                className={`rounded-2xl border-2 transition-colors ${on ? 'border-orange-300 bg-orange-50' : 'border-gray-100 bg-gray-50'}`}
              >
                <div className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                  <button type="button" onClick={() => setSelected(i)} aria-pressed={on} className="flex-1 text-left">
                    <span className="text-gray-500">{t('visitN', { n: i + 1 })}: </span>
                    <span className="text-gray-900 font-semibold tabular-nums">
                      {fromMinutes(r.s)} - {fromMinutes(r.e)}
                    </span>
                    <span className="text-gray-500">
                      {' '}
                      · {formatHours((r.e - r.s) / 60, locale)} {unit}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setError('');
                      setSelected(0);
                      onChange(value.filter((_, j) => j !== i));
                    }}
                    title={t('remove')}
                    aria-label={t('remove')}
                    className="p-2 -m-1 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                {on && (
                  <div className="grid grid-cols-2 gap-2 px-3 pb-3">
                    {(['start', 'end'] as const).map((edge) => (
                      <div key={edge}>
                        <p className="text-[11px] text-gray-500 mb-1 text-center">{t(edge)}</p>
                        <div className="flex items-center justify-between rounded-xl bg-white border border-orange-200">
                          <button
                            type="button"
                            onClick={() => step(i, edge, -SLOT_STEP_MIN)}
                            disabled={!canStep(i, edge, -SLOT_STEP_MIN)}
                            aria-label={`${t(edge)}: ${t('earlier')}`}
                            className="w-10 h-10 flex items-center justify-center rounded-xl text-orange-600 hover:bg-orange-50 disabled:text-gray-300 disabled:hover:bg-transparent"
                          >
                            <Minus className="w-4 h-4" />
                          </button>
                          <span className="font-semibold text-gray-900 tabular-nums">{fromMinutes(edge === 'start' ? r.s : r.e)}</span>
                          <button
                            type="button"
                            onClick={() => step(i, edge, SLOT_STEP_MIN)}
                            disabled={!canStep(i, edge, SLOT_STEP_MIN)}
                            aria-label={`${t(edge)}: ${t('later')}`}
                            className="w-10 h-10 flex items-center justify-center rounded-xl text-orange-600 hover:bg-orange-50 disabled:text-gray-300 disabled:hover:bg-transparent"
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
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
      {value.length > 0 && (
        <div className="mt-2 flex justify-center">
          <button
            type="button"
            onClick={() => {
              setError('');
              setSelected(0);
              onChange([]);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-gray-600 bg-gray-100 hover:bg-gray-200"
          >
            <RotateCcw className="w-3.5 h-3.5" /> {t('resetAll')}
          </button>
        </div>
      )}
    </div>
  );
}
