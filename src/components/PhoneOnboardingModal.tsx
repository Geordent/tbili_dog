// ============================================
// Phone Onboarding Modal
// Shows when user has no phone number after OAuth
// ============================================

'use client';

import { useState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { Phone, Loader2, X, AlertCircle } from 'lucide-react';
import { createSupabaseBrowser } from '@/lib/supabase/client';
import type { User } from '@supabase/supabase-js';
import { loadDraft } from '@/lib/booking-draft';

interface PhoneOnboardingModalProps {
  user: User;
  onComplete: () => void;
}

export default function PhoneOnboardingModal({ user, onComplete }: PhoneOnboardingModalProps) {
  const t = useTranslations();
  const [phone, setPhone] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  // Prefill: the phone typed at sign-up, or in the booking form before
  // signing in (lib/booking-draft). The person only has to confirm it.
  useEffect(() => {
    const fromSignUp = typeof user.user_metadata?.phone === 'string' ? user.user_metadata.phone : '';
    const fromDraft = loadDraft()?.phone ?? '';
    const known = fromSignUp || fromDraft;
    if (known) setPhone((cur) => cur || known);
  }, [user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Basic validation
    const cleanPhone = phone.trim();
    if (cleanPhone.length < 5) {
      setError(t('errors.invalidPhone'));
      return;
    }

    setIsLoading(true);
    setError('');

    try {
      // Update profile via API
      const response = await fetch('/api/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split('@')[0] || 'User',
          phone: cleanPhone,
        }),
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Failed to save phone');
      }

      // Also update user metadata (optional, for consistency)
      const supabase = createSupabaseBrowser();
      await supabase.auth.updateUser({
        data: { phone: cleanPhone },
      });

      onComplete();
    } catch (err) {
      console.error('Phone save error:', err);
      setError(t('errors.somethingWrong'));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      {/* Backdrop - cannot be clicked to close */}
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />

      {/* Modal */}
      <div className="relative w-full max-w-md bg-white rounded-3xl shadow-2xl p-8 animate-in fade-in zoom-in duration-300">
        {/* Icon */}
        <div className="w-16 h-16 bg-gradient-to-br from-orange-400 to-amber-500 rounded-2xl flex items-center justify-center mx-auto mb-6 shadow-lg shadow-orange-200">
          <Phone className="w-8 h-8 text-white" />
        </div>

        {/* Title */}
        <h2 className="text-2xl font-bold text-gray-900 text-center mb-2">
          {t('onboarding.phoneTitle')}
        </h2>

        {/* Description */}
        <p className="text-gray-500 text-center mb-6">
          {t('onboarding.phoneDescription')}
        </p>

        {/* Error */}
        {error && (
          <div className="mb-4 p-3 bg-red-50 border border-red-100 rounded-xl text-sm text-red-600 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            {error}
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="relative">
            <Phone className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder={t('booking.phone')}
              className="w-full pl-12 pr-4 py-4 rounded-xl border border-gray-200 focus:border-orange-500 focus:ring-2 focus:ring-orange-100 outline-none transition-all text-lg"
              autoFocus
              required
            />
          </div>

          <button
            type="submit"
            disabled={isLoading || !phone.trim()}
            className="w-full py-4 px-4 gradient-primary text-white font-bold rounded-xl shadow-lg shadow-orange-200 hover:opacity-90 disabled:opacity-50 transition-all flex items-center justify-center gap-2 text-lg"
          >
            {isLoading ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                {t('common.loading')}
              </>
            ) : (
              t('common.save')
            )}
          </button>
        </form>

        {/* Hint */}
        <p className="text-xs text-gray-400 text-center mt-4">
          {t('onboarding.phoneHint')}
        </p>
      </div>
    </div>
  );
}
