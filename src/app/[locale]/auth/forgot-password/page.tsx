// ============================================
// Forgot password (temporary): reset emails need our own SMTP, which is not
// set up yet (Supabase's built-in mailer only reaches project members). Until
// then the client writes to us in Telegram and an admin sets a new password
// in /admin/clients.
// ============================================

import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ArrowLeft, KeyRound, Send } from 'lucide-react';
import { Link } from '@/i18n/routing';
import { getAppSettings } from '@/lib/settings';

export const revalidate = 60;

interface PageProps {
  params: Promise<{ locale: string }>;
}

export default async function ForgotPasswordPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations();
  const settings = await getAppSettings();
  const telegramUrl = `https://t.me/${settings.contactTelegram.replace(/^@/, '')}`;

  return (
    <div className="bg-pattern min-h-screen flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md">
        <Link
          href="/auth/login"
          className="inline-flex items-center gap-2 text-sm text-gray-500 hover:text-primary-500 mb-8 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          {t('auth.signIn')}
        </Link>

        <div className="bg-white rounded-3xl shadow-xl p-8 text-center">
          <div className="w-16 h-16 bg-gradient-to-br from-orange-400 to-amber-500 rounded-2xl flex items-center justify-center mx-auto mb-4 shadow-lg shadow-orange-200">
            <KeyRound className="w-8 h-8 text-white" />
          </div>
          <h1 className="text-2xl font-bold text-gray-900 mb-3">{t('forgotPassword.title')}</h1>
          <p className="text-gray-600 mb-6">{t('forgotPassword.text')}</p>
          <a
            href={telegramUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 w-full px-5 py-3 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 text-white font-semibold shadow-lg shadow-orange-200 hover:opacity-95"
          >
            <Send className="w-5 h-5" />
            {t('forgotPassword.button')}
          </a>
          <p className="text-xs text-gray-400 mt-4">{t('forgotPassword.hint')}</p>
        </div>
      </div>
    </div>
  );
}
