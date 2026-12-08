'use client';

// ============================================
// hCaptcha for email sign-up / sign-in (Supabase Auth "Bot and Abuse
// Protection"). Rendered only when NEXT_PUBLIC_HCAPTCHA_SITE_KEY is set, so
// the code can ship before CAPTCHA is switched on in Supabase.
// Order to enable: 1) site key in Vercel + redeploy, 2) secret in Supabase.
// (Once Supabase requires CAPTCHA, every email sign-in needs a token.)
// ============================================

import { forwardRef, useImperativeHandle, useRef } from 'react';
import HCaptcha from '@hcaptcha/react-hcaptcha';
import { useLocale } from 'next-intl';

export const HCAPTCHA_SITE_KEY = process.env.NEXT_PUBLIC_HCAPTCHA_SITE_KEY || '';
export const captchaEnabled = HCAPTCHA_SITE_KEY !== '';

export interface AuthCaptchaHandle {
  /** Tokens are single-use: reset after every attempt. */
  reset: () => void;
}

const AuthCaptcha = forwardRef<AuthCaptchaHandle, { onToken: (token: string | null) => void }>(
  function AuthCaptcha({ onToken }, ref) {
    const locale = useLocale();
    const inner = useRef<HCaptcha>(null);
    useImperativeHandle(ref, () => ({
      reset: () => {
        inner.current?.resetCaptcha();
        onToken(null);
      },
    }));

    if (!captchaEnabled) return null;
    return (
      <div className="flex justify-center">
        <HCaptcha
          ref={inner}
          sitekey={HCAPTCHA_SITE_KEY}
          languageOverride={locale}
          onVerify={(token) => onToken(token)}
          onExpire={() => onToken(null)}
          onError={() => onToken(null)}
        />
      </div>
    );
  }
);

export default AuthCaptcha;
