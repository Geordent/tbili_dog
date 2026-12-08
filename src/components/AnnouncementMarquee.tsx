'use client';

// ============================================
// Announcement on the landing (text from /admin): a ticker so it is noticed
// and long texts fit. Pauses on hover (mouse) and toggles on tap (touch).
// The text is duplicated once and the track moves by 50% for a seamless loop.
// prefers-reduced-motion: no movement, the text wraps (globals.css).
// ============================================

import { useState } from 'react';

export default function AnnouncementMarquee({ text }: { text: string }) {
  const [paused, setPaused] = useState(false);
  // Short texts are repeated inside each copy so the bar never shows a long
  // empty gap (~60 characters fill the widest bar).
  const repeats = Math.max(1, Math.min(6, Math.ceil(60 / Math.max(1, text.length))));
  const items = Array.from({ length: repeats }, () => text);
  // ~0.22 s per character of one copy, at least 14 s: nothing flickers by.
  const duration = Math.max(14, Math.round(text.length * repeats * 0.22));

  return (
    <div
      className="announcement-marquee group relative w-full max-w-2xl overflow-hidden rounded-full bg-white/90 shadow-md border border-orange-100 mb-6"
      role="marquee"
      aria-label={text}
      onClick={() => setPaused((p) => !p)}
      data-paused={paused ? 'true' : 'false'}
    >
      {/* Soft fade at both edges. */}
      <div className="pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-white to-transparent z-10" />
      <div className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-white to-transparent z-10" />
      <div className="announcement-track flex w-max items-center py-2" style={{ animationDuration: `${duration}s` }}>
        {[0, 1].map((i) => (
          <span
            key={i}
            aria-hidden={i === 1}
            className="font-script text-xl sm:text-2xl text-orange-600 whitespace-nowrap min-w-[42rem] flex items-center"
          >
            {items.map((t, j) => (
              <span key={j} className="flex items-center gap-6 pr-6">
                {t}
                <span className="text-orange-300 text-base">🐾</span>
              </span>
            ))}
          </span>
        ))}
      </div>
    </div>
  );
}
