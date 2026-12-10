// ============================================
// Registration Page
// ============================================

'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useRouter } from '@/i18n/routing';
import { createSupabaseBrowser } from '@/lib/supabase/client';
import { signUpSchema, type SignUpData } from '@/lib/validations';
import { authErrorKey } from '@/lib/auth-errors';
import { safeReturnTo } from '@/lib/return-to';
import { loadDraft } from '@/lib/booking-draft';
import InAppBrowserHint from '@/components/InAppBrowserHint';
import AuthCaptcha, { captchaEnabled, type AuthCaptchaHandle } from '@/components/AuthCaptcha';
import { Mail, Lock, User, Phone, Loader2, AlertCircle, ArrowLeft, CheckCircle2 } from 'lucide-react';

export default function RegisterPage() {
  const t = useTranslations();
  const router = useRouter();
  const [isLoading, setIsLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const captchaRef = useRef<AuthCaptchaHandle>(null);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm<SignUpData>({
    resolver: zodResolver(signUpSchema),
  });

  // Came from the booking form: go back there after sign-up, and fill the
  // name and phone the person already typed in the booking form.
  const [returnTo, setReturnTo] = useState<string | null>(null);
  useEffect(() => {
    setReturnTo(safeReturnTo(new URLSearchParams(window.location.search).get('returnTo')));
    const draft = loadDraft();
    if (draft?.fullName) setValue('fullName', draft.fullName);
    if (draft?.phone) setValue('phone', draft.phone);
  }, [setValue]);

  const onSubmit = async (data: SignUpData) => {
    if (captchaEnabled && !captchaToken) {
      setError(t('authErrors.captchaRequired'));
      return;
    }
    setIsLoading(true);
    setError('');

    try {
      const supabase = createSupabaseBrowser();
      const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || window.location.origin;

      // Sign up with email/password
      const { data: authData, error: authError } = await supabase.auth.signUp({
        email: data.email,
        password: data.password,
        options: {
          // Used only while "Confirm email" is on in Supabase.
          emailRedirectTo: `${siteUrl}/auth/callback?next=/dashboard`,
          captchaToken: captchaToken ?? undefined,
          data: {
            full_name: data.fullName,
            phone: data.phone,
          },
        },
      });

      if (authError) {
        setError(t(`authErrors.${authErrorKey(authError)}`));
        return;
      }

      // With email confirmation on, Supabase hides an existing address by
      // returning a user without identities (and sends nothing).
      if (authData.user && authData.user.identities?.length === 0) {
        setError(t('authErrors.emailTaken'));
        return;
      }

      // "Confirm email" off in Supabase: the user is signed in right away.
      // The dashboard creates the profile (name + phone from the form).
      if (authData.session) {
        if (returnTo) {
          window.location.assign(returnTo);
          return;
        }
        router.push('/dashboard');
        router.refresh();
        return;
      }

      // Confirmation on: ask to click the link in the email.
      setSuccess(true);
    } catch {
      setError(t('errors.somethingWrong'));
    } finally {
      setIsLoading(false);
      // A CAPTCHA token works once; get a fresh one for the next attempt.
      captchaRef.current?.reset();
    }
  };

  const handleGoogleLogin = async () => {
    setIsGoogleLoading(true);
    setError('');

    try {
      const supabase = createSupabaseBrowser();

      // Use NEXT_PUBLIC_SITE_URL if available, otherwise use window.location.origin
      const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || window.location.origin;

      const { error: authError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${siteUrl}/auth/callback?next=${encodeURIComponent(returnTo || '/dashboard')}`,
          queryParams: {
            access_type: 'offline',
            prompt: 'consent',
          },
        },
      });

      if (authError) {
        setError(authError.message);
        setIsGoogleLoading(false);
      }
    } catch (err) {
      setError(t('errors.somethingWrong'));
      setIsGoogleLoading(false);
    }
  };

  // Success state
  if (success) {
    return (
      <div className="bg-pattern min-h-screen flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-md">
          <div className="bg-white rounded-3xl shadow-xl p-8 text-center">
            <div className="w-20 h-20 bg-sage-100 rounded-full flex items-center justify-center mx-auto mb-6">
              <CheckCircle2 className="w-10 h-10 text-sage-500" />
            </div>
            <h1 className="text-2xl font-bold text-gray-900 mb-3">
              {t('auth.signUp')} ✓
            </h1>
            <p className="text-gray-600 mb-6">
              {t('authErrors.checkEmail')}
            </p>
            <Link
              href="/auth/login"
              className="text-primary-500 hover:text-primary-600 font-medium"
            >
              ← {t('auth.signIn')}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-pattern min-h-screen flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md">
        {/* Back link */}
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-sm text-gray-500 hover:text-primary-500 mb-8 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          {t('common.back')}
        </Link>

        {/* Card */}
        <div className="bg-white rounded-3xl shadow-xl p-8">
          {/* Header */}
          <div className="text-center mb-8">
            <div className="w-16 h-16 bg-gradient-to-br from-orange-400 to-amber-500 rounded-2xl flex items-center justify-center mx-auto mb-4 shadow-lg shadow-orange-200">
              <span className="text-3xl">🐕</span>
            </div>
            <h1 className="text-2xl font-bold text-gray-900">{t('auth.signUp')}</h1>
            <p className="text-sm text-gray-500 mt-2">{t('common.brandName')}</p>
          </div>

          {/* Error */}
          {error && (
            <div className="mb-6 p-3 bg-red-50 border border-red-100 rounded-xl text-sm text-red-600 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              {error}
            </div>
          )}

          {/* Form */}
{/* Came from the booking form: the request is kept and comes back after sign-in */}
          {returnTo?.includes('resume=') && (
            <div className="mb-6 p-3 bg-sage-50 border border-sage-200 rounded-xl text-sm text-sage-800">
              {t('booking.authDraftHint')}
            </div>
          )}

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div>
              <div className="relative">
                <User className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
                <input
                  {...register('fullName')}
                  type="text"
                  placeholder={t('booking.yourName')}
                  className={`w-full pl-12 pr-4 py-3 rounded-xl border ${
                    errors.fullName ? 'border-red-300 bg-red-50' : 'border-gray-200'
                  } focus:border-primary-500 focus:ring-2 focus:ring-orange-100 outline-none transition-all`}
                />
              </div>
              {errors.fullName && (
                <p className="text-xs text-red-500 mt-1">{t('errors.required')}</p>
              )}
            </div>

            <div>
              <div className="relative">
                <Mail className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
                <input
                  {...register('email')}
                  type="email"
                  placeholder={t('auth.email')}
                  className={`w-full pl-12 pr-4 py-3 rounded-xl border ${
                    errors.email ? 'border-red-300 bg-red-50' : 'border-gray-200'
                  } focus:border-primary-500 focus:ring-2 focus:ring-orange-100 outline-none transition-all`}
                />
              </div>
              {errors.email && (
                <p className="text-xs text-red-500 mt-1">{t('errors.invalidEmail')}</p>
              )}
            </div>

            <div>
              <div className="relative">
                <Phone className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
                <input
                  {...register('phone')}
                  type="tel"
                  placeholder={t('booking.phone')}
                  className={`w-full pl-12 pr-4 py-3 rounded-xl border ${
                    errors.phone ? 'border-red-300 bg-red-50' : 'border-gray-200'
                  } focus:border-primary-500 focus:ring-2 focus:ring-orange-100 outline-none transition-all`}
                />
              </div>
              {errors.phone && (
                <p className="text-xs text-red-500 mt-1">{t('errors.invalidPhone')}</p>
              )}
            </div>

            <div>
              <div className="relative">
                <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
                <input
                  {...register('password')}
                  type="password"
                  placeholder={t('auth.password')}
                  className={`w-full pl-12 pr-4 py-3 rounded-xl border ${
                    errors.password ? 'border-red-300 bg-red-50' : 'border-gray-200'
                  } focus:border-primary-500 focus:ring-2 focus:ring-orange-100 outline-none transition-all`}
                />
              </div>
              {errors.password && (
                <p className="text-xs text-red-500 mt-1">{t('errors.passwordTooShort')}</p>
              )}
            </div>

            <div>
              <div className="relative">
                <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
                <input
                  {...register('confirmPassword')}
                  type="password"
                  placeholder={t('auth.confirmPassword')}
                  className={`w-full pl-12 pr-4 py-3 rounded-xl border ${
                    errors.confirmPassword ? 'border-red-300 bg-red-50' : 'border-gray-200'
                  } focus:border-primary-500 focus:ring-2 focus:ring-orange-100 outline-none transition-all`}
                />
              </div>
              {errors.confirmPassword && (
                <p className="text-xs text-red-500 mt-1">{t('errors.passwordMismatch')}</p>
              )}
            </div>

            <AuthCaptcha ref={captchaRef} onToken={setCaptchaToken} />

            <button
              type="submit"
              disabled={isLoading}
              className="w-full py-3 px-4 gradient-primary text-white font-bold rounded-xl shadow-lg shadow-orange-200 hover:opacity-90 disabled:opacity-50 transition-all flex items-center justify-center gap-2"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  {t('common.loading')}
                </>
              ) : (
                t('auth.signUp')
              )}
            </button>
          </form>

          {/* Divider */}
          <div className="relative my-6">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-gray-200"></div>
            </div>
            <div className="relative flex justify-center text-sm">
              <span className="px-4 bg-white text-gray-500">
                {t('auth.orContinueWith')}
              </span>
            </div>
          </div>

          {/* Google Login */}
          <InAppBrowserHint />
          <button
            onClick={handleGoogleLogin}
            disabled={isGoogleLoading || isLoading}
            className="w-full py-3 px-4 bg-white border border-gray-200 hover:bg-gray-50 disabled:bg-gray-50 disabled:cursor-not-allowed text-gray-700 font-medium rounded-xl transition-all flex items-center justify-center gap-3"
          >
            {isGoogleLoading ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                {t('common.loading')}
              </>
            ) : (
              <>
                <svg className="w-5 h-5" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  />
                </svg>
                {t('auth.google')}
              </>
            )}
          </button>

          {/* Login link */}
          <p className="text-center text-sm text-gray-500 mt-6">
            {t('auth.hasAccount')}{' '}
            <Link href={returnTo ? `/auth/login?returnTo=${encodeURIComponent(returnTo)}` : '/auth/login'} className="text-primary-500 hover:text-primary-600 font-medium">
              {t('auth.signIn')}
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
