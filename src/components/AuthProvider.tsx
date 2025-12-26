// ============================================
// Auth Provider
// Handles auth state and phone onboarding
// ============================================

'use client';

import { useEffect, useState, useCallback } from 'react';
import { createSupabaseBrowser } from '@/lib/supabase/client';
import PhoneOnboardingModal from './PhoneOnboardingModal';
import type { User } from '@supabase/supabase-js';

interface AuthProviderProps {
  children: React.ReactNode;
}

export default function AuthProvider({ children }: AuthProviderProps) {
  const [user, setUser] = useState<User | null>(null);
  const [needsPhone, setNeedsPhone] = useState(false);
  const [isChecking, setIsChecking] = useState(true);

  const checkPhoneStatus = useCallback(async (currentUser: User) => {
    // Check if phone exists in user metadata
    const metadataPhone = currentUser.user_metadata?.phone || currentUser.user_metadata?.phone_number;
    if (metadataPhone) {
      setNeedsPhone(false);
      return;
    }

    // Check if phone exists in profiles table
    try {
      const supabase = createSupabaseBrowser();
      const { data: profile, error } = await supabase
        .from('profiles')
        .select('phone')
        .eq('auth_user_id', currentUser.id)
        .single();

      if (error) {
        // Profile doesn't exist, show modal
        setNeedsPhone(true);
        return;
      }

      const phone = (profile as { phone: string | null })?.phone;
      if (phone && phone.trim().length > 0) {
        setNeedsPhone(false);
      } else {
        setNeedsPhone(true);
      }
    } catch (error) {
      // If profile doesn't exist or error, show modal
      console.error('Error checking profile:', error);
      setNeedsPhone(true);
    }
  }, []);

  useEffect(() => {
    const supabase = createSupabaseBrowser();

    // Initial check
    const initAuth = async () => {
      try {
        const { data: { user: currentUser } } = await supabase.auth.getUser();

        if (currentUser) {
          setUser(currentUser);
          await checkPhoneStatus(currentUser);
        }
      } catch (error) {
        console.error('Auth init error:', error);
      } finally {
        setIsChecking(false);
      }
    };

    initAuth();

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        const currentUser = session?.user ?? null;
        setUser(currentUser);

        if (currentUser) {
          // Small delay to ensure profile is created after OAuth
          if (event === 'SIGNED_IN') {
            setTimeout(() => checkPhoneStatus(currentUser), 500);
          } else {
            await checkPhoneStatus(currentUser);
          }
        } else {
          setNeedsPhone(false);
        }
      }
    );

    return () => {
      subscription.unsubscribe();
    };
  }, [checkPhoneStatus]);

  const handlePhoneComplete = useCallback(() => {
    setNeedsPhone(false);
  }, []);

  // Don't block rendering while checking
  return (
    <>
      {children}
      {/* Show modal only when user is logged in but has no phone */}
      {!isChecking && user && needsPhone && (
        <PhoneOnboardingModal user={user} onComplete={handlePhoneComplete} />
      )}
    </>
  );
}
