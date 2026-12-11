'use client';

import { useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { ExternalLink } from 'lucide-react';
import { isTelegramInAppBrowser } from '@/lib/in-app-browser';

/** Shown above the Google button when the page is open in Telegram's built-in browser. */
export default function InAppBrowserHint() {
  const t = useTranslations('authErrors');
  // The server cannot see window, so it renders nothing; the browser decides
  // after hydration (no mismatch). Nothing changes later, so no subscription.
  const show = useSyncExternalStore(
    () => () => {},
    () => isTelegramInAppBrowser(navigator.userAgent, window),
    () => false
  );
  if (!show) return null;
  return (
    <div className="mb-3 p-3 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-800 flex items-start gap-2">
      <ExternalLink className="w-4 h-4 flex-shrink-0 mt-0.5" />
      <span>{t('openInBrowser')}</span>
    </div>
  );
}
