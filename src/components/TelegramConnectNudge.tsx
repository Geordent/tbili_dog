'use client';

// ============================================
// "Connect Telegram" nudge. Booking confirmations, rejections and date
// changes reach the client only through the bot, and only once Telegram is
// linked to the account. The connect button used to sit deep in the Profile
// tab, so most clients never linked it and admins had to call them.
// Shown in the cabinet (until linked) and right after a booking request.
// ============================================

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Send, Loader2, RefreshCw } from 'lucide-react';

export default function TelegramConnectNudge({
  variant = 'banner',
  onLinked,
}: {
  variant?: 'banner' | 'compact';
  /** Called by "I connected it": the parent re-reads the profile. */
  onLinked?: () => void;
}) {
  const t = useTranslations('telegramNudge');
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState(false);
  const [error, setError] = useState('');

  const connect = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/telegram/connect');
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.url) {
        window.open(data.url, '_blank', 'noopener,noreferrer');
        setOpened(true);
      } else {
        setError(t('error'));
      }
    } catch {
      setError(t('error'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={`rounded-2xl border border-[#229ED9]/30 bg-gradient-to-r from-sky-50 to-cyan-50 ${
        variant === 'banner' ? 'p-5 shadow-sm' : 'p-4'
      }`}
    >
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-[#229ED9] flex items-center justify-center shrink-0">
          <Send className="w-5 h-5 text-white" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-gray-900">{t('title')}</p>
          <p className="text-sm text-gray-600 mt-1">{t('text')}</p>
          {variant === 'banner' && (
            <ul className="text-sm text-gray-600 mt-2 space-y-0.5 list-disc pl-5">
              <li>{t('benefit1')}</li>
              <li>{t('benefit2')}</li>
              <li>{t('benefit3')}</li>
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <button
              type="button"
              onClick={connect}
              disabled={busy}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#229ED9] hover:bg-[#1a8bc7] text-white text-sm font-semibold disabled:opacity-60"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              {t('button')}
            </button>
            {opened && onLinked && (
              <button
                type="button"
                onClick={onLinked}
                className="inline-flex items-center gap-2 px-3 py-2.5 rounded-xl bg-white border border-gray-200 text-sm text-gray-700 hover:bg-gray-50"
              >
                <RefreshCw className="w-4 h-4" />
                {t('done')}
              </button>
            )}
          </div>
          {opened && <p className="text-xs text-gray-500 mt-2">{t('hint')}</p>}
          {error && <p className="text-xs text-red-600 mt-2">{error}</p>}
        </div>
      </div>
    </div>
  );
}
