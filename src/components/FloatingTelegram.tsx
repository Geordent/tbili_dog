'use client';

// ============================================
// Floating "Chat in Telegram" button.
// It used to be a bare round paper-plane icon with a pulse, which on phones
// looked like the "send" button of the booking form: people tapped it to
// submit and landed in Telegram. Now it is a labelled pill, without the pulse,
// and it hides while the booking section (#booking) is on screen.
// ============================================

import { useEffect, useState } from 'react';
import { Send } from 'lucide-react';

export default function FloatingTelegram({ href, label }: { href: string; label: string }) {
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const target = document.getElementById('booking');
    if (!target || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => setHidden(entry.isIntersecting), {
      // Count the form as "on screen" a bit before it reaches the bottom edge.
      rootMargin: '0px 0px -15% 0px',
    });
    io.observe(target);
    return () => io.disconnect();
  }, []);

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-hidden={hidden}
      tabIndex={hidden ? -1 : 0}
      className={`fixed bottom-5 right-4 z-50 inline-flex items-center gap-2 pl-3 pr-4 h-11 rounded-full bg-[#229ED9] hover:bg-[#1a8bc7] text-white text-sm font-semibold shadow-lg transition-all duration-300 ${
        hidden ? 'opacity-0 translate-y-4 pointer-events-none' : 'opacity-100 translate-y-0'
      }`}
    >
      <Send className="w-4 h-4" />
      {label}
    </a>
  );
}
