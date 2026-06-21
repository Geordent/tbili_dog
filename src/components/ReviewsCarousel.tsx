'use client';

// ============================================
// ReviewsCarousel — swipeable client reviews strip for the landing page
// ============================================

import { useEffect, useRef, useState } from 'react';
import { Star, ChevronLeft, ChevronRight } from 'lucide-react';

export interface ReviewItem {
  id: string;
  author: string;
  text: string;
  rating: number;
  source: string | null;
}

const SOURCE_LABELS: Record<string, string> = {
  google: 'Google',
  yandex: 'Яндекс',
};

export default function ReviewsCarousel({
  reviews,
  title,
  subtitle,
}: {
  reviews: ReviewItem[];
  title: string;
  subtitle: string;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [hasOverflow, setHasOverflow] = useState(false);

  // Show arrows only when the strip actually overflows; otherwise center it.
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const check = () => setHasOverflow(el.scrollWidth > el.clientWidth + 4);
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, [reviews.length]);

  const scrollBy = (dir: number) => {
    trackRef.current?.scrollBy({ left: dir * 340, behavior: 'smooth' });
  };

  if (!reviews.length) return null;

  return (
    <section className="py-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center mb-8">
          <h3 className="text-2xl font-bold text-gray-900 mb-2">{title}</h3>
          <p className="text-gray-500">{subtitle}</p>
        </div>

        <div className="relative">
          {/* Prev / next (desktop) — only when the strip overflows */}
          {hasOverflow && (
            <>
              <button
                type="button"
                aria-label="Назад"
                onClick={() => scrollBy(-1)}
                className="hidden md:flex absolute -left-3 top-1/2 -translate-y-1/2 z-10 w-10 h-10 items-center justify-center rounded-full bg-white shadow-md hover:shadow-lg text-gray-600 hover:text-orange-600 transition"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <button
                type="button"
                aria-label="Вперёд"
                onClick={() => scrollBy(1)}
                className="hidden md:flex absolute -right-3 top-1/2 -translate-y-1/2 z-10 w-10 h-10 items-center justify-center rounded-full bg-white shadow-md hover:shadow-lg text-gray-600 hover:text-orange-600 transition"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </>
          )}

          {/* Centered when few cards; scrolls when it overflows */}
          <div className="flex justify-center">
            <div
              ref={trackRef}
              className="flex gap-4 overflow-x-auto snap-x snap-mandatory no-scrollbar pb-2 px-1 max-w-full"
            >
            {reviews.map((r) => (
              <article
                key={r.id}
                className="snap-start shrink-0 w-[280px] sm:w-[340px] bg-white/80 backdrop-blur-md border border-white/50 rounded-3xl p-6 shadow-md"
              >
                <div className="flex items-center gap-0.5 mb-3">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Star
                      key={i}
                      className={`w-4 h-4 ${i < r.rating ? 'text-amber-400 fill-amber-400' : 'text-gray-300'}`}
                    />
                  ))}
                </div>
                <p className="text-gray-700 text-sm leading-relaxed mb-4 whitespace-pre-line">{r.text}</p>
                <div className="text-sm font-semibold text-gray-900">
                  {r.author}
                  {r.source && SOURCE_LABELS[r.source] && (
                    <span className="ml-2 text-xs font-normal text-gray-400">
                      · {SOURCE_LABELS[r.source]}
                    </span>
                  )}
                </div>
              </article>
            ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
