'use client';

// Shown when a guest presses "Забронировать": the form is already saved in
// this browser (lib/booking-draft), the person signs in or registers and
// comes back to the filled form.

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { createSupabaseBrowser } from '@/lib/supabase/client';
import { LogIn, UserPlus, Loader2, X } from 'lucide-react';

export default function AuthPromptModal({ returnTo, onClose }: { returnTo: string; onClose: () => void }) {
  const t = useTranslations();
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState('');
  const q = `?returnTo=${encodeURIComponent(returnTo)}`;

  const google = async () => {
    setGoogleLoading(true);
    setError('');
    try {
      const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || window.location.origin;
      const { error: authError } = await createSupabaseBrowser().auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${siteUrl}/auth/callback?next=${encodeURIComponent(returnTo)}`,
          queryParams: { access_type: 'offline', prompt: 'consent' },
        },
      });
      if (authError) throw authError;
    } catch {
      setError(t('errors.somethingWrong'));
      setGoogleLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-prompt-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-md bg-white rounded-3xl shadow-2xl p-6">
        <button
          type="button"
          onClick={onClose}
          aria-label={t('booking.authPromptClose')}
          className="absolute top-4 right-4 p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100"
        >
          <X className="w-5 h-5" />
        </button>
        <div className="w-14 h-14 bg-orange-100 rounded-2xl flex items-center justify-center mb-4 text-2xl">🐕</div>
        <h3 id="auth-prompt-title" className="text-lg font-bold text-gray-900 mb-1 pr-8">
          {t('booking.authPromptTitle')}
        </h3>
        <p className="text-sm text-gray-600 mb-5">{t('booking.authPromptText')}</p>

        {error && <p className="mb-3 text-sm text-red-600">{error}</p>}

        <div className="space-y-3">
          <Link
            href={`/auth/register${q}`}
            className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 gradient-primary text-white font-bold rounded-xl shadow-lg shadow-orange-200 hover:opacity-90"
          >
            <UserPlus className="w-5 h-5" />
            {t('booking.authPromptRegister')}
          </Link>
          <Link
            href={`/auth/login${q}`}
            className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 bg-white border border-gray-200 hover:bg-gray-50 text-gray-800 font-semibold rounded-xl"
          >
            <LogIn className="w-5 h-5" />
            {t('booking.authPromptLogin')}
          </Link>
          <button
            type="button"
            onClick={google}
            disabled={googleLoading}
            className="w-full inline-flex items-center justify-center gap-3 py-3 px-4 bg-white border border-gray-200 hover:bg-gray-50 disabled:opacity-60 text-gray-700 font-medium rounded-xl"
          >
            {googleLoading ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
              </svg>
            )}
            {t('auth.google')}
          </button>
        </div>
        <p className="mt-4 text-xs text-gray-400 text-center">{t('booking.authPromptSaved')}</p>
      </div>
    </div>
  );
}
