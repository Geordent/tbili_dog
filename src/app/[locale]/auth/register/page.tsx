// ============================================
// Registration Page
// ============================================

'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useRouter } from '@/i18n/routing';
import { createSupabaseBrowser } from '@/lib/supabase/client';
import { signUpSchema, type SignUpData } from '@/lib/validations';
import { Mail, Lock, User, Phone, Loader2, AlertCircle, ArrowLeft, CheckCircle2 } from 'lucide-react';

export default function RegisterPage() {
  const t = useTranslations();
  const router = useRouter();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<SignUpData>({
    resolver: zodResolver(signUpSchema),
  });

  const onSubmit = async (data: SignUpData) => {
    setIsLoading(true);
    setError('');

    try {
      const supabase = createSupabaseBrowser();

      // Sign up with email/password
      const { data: authData, error: authError } = await supabase.auth.signUp({
        email: data.email,
        password: data.password,
        options: {
          data: {
            full_name: data.fullName,
            phone: data.phone,
          },
        },
      });

      if (authError) {
        setError(authError.message);
        return;
      }

      // Profile will be created via trigger or on first login
      // The auth callback will handle profile creation

      setSuccess(true);
    } catch (err) {
      setError(t('errors.somethingWrong'));
    } finally {
      setIsLoading(false);
    }
  };

  // Success state
  if (success) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-md">
          <div className="bg-white rounded-3xl shadow-xl p-8 text-center">
            <div className="w-20 h-20 bg-sage-100 rounded-full flex items-center justify-center mx-auto mb-6">
              <CheckCircle2 className="w-10 h-10 text-sage-500" />
            </div>
            <h1 className="text-2xl font-bold text-gray-900 mb-3">
              {t('auth.signUp')} ✓
            </h1>
            <p className="text-gray-600 mb-6">
              Check your email for a confirmation link to complete your registration.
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
    <div className="min-h-screen flex items-center justify-center px-4 py-12">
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

          {/* Login link */}
          <p className="text-center text-sm text-gray-500 mt-6">
            {t('auth.hasAccount')}{' '}
            <Link href="/auth/login" className="text-primary-500 hover:text-primary-600 font-medium">
              {t('auth.signIn')}
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
