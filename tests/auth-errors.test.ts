import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { authErrorKey, type AuthErrorKey } from '@/lib/auth-errors';

describe('authErrorKey', () => {
  it('maps Supabase codes', () => {
    expect(authErrorKey({ code: 'user_already_exists' })).toBe('emailTaken');
    expect(authErrorKey({ code: 'email_exists' })).toBe('emailTaken');
    expect(authErrorKey({ code: 'weak_password' })).toBe('weakPassword');
    expect(authErrorKey({ code: 'email_address_invalid' })).toBe('invalidEmail');
    expect(authErrorKey({ code: 'email_address_not_authorized' })).toBe('emailSendFailed');
    expect(authErrorKey({ code: 'over_email_send_rate_limit' })).toBe('tooManyAttempts');
    expect(authErrorKey({ code: 'invalid_credentials' })).toBe('invalidCredentials');
    expect(authErrorKey({ code: 'email_not_confirmed' })).toBe('emailNotConfirmed');
    expect(authErrorKey({ code: 'signup_disabled' })).toBe('signupDisabled');
    expect(authErrorKey({ code: 'captcha_failed' })).toBe('captchaFailed');
    expect(authErrorKey({ code: 'pkce_code_verifier_not_found' })).toBe('openInBrowser');
    expect(authErrorKey({ message: 'captcha protection: request disallowed (no-captcha-response)' })).toBe('captchaFailed');
  });

  it('falls back to the message text', () => {
    expect(authErrorKey({ message: 'Error sending confirmation email' })).toBe('emailSendFailed');
    expect(authErrorKey({ message: 'User already registered' })).toBe('emailTaken');
    expect(authErrorKey({ message: 'Invalid login credentials' })).toBe('invalidCredentials');
    expect(authErrorKey({ message: 'Email not confirmed' })).toBe('emailNotConfirmed');
    expect(authErrorKey({ status: 429, message: 'x' })).toBe('tooManyAttempts');
    expect(authErrorKey({ message: 'something new' })).toBe('unknown');
    expect(authErrorKey(null)).toBe('unknown');
  });

  it('every key has a text in ru / en / ka', () => {
    const keys: (AuthErrorKey | 'checkEmail')[] = [
      'emailTaken', 'weakPassword', 'invalidEmail', 'emailSendFailed', 'tooManyAttempts',
      'invalidCredentials', 'emailNotConfirmed', 'signupDisabled', 'captchaFailed', 'openInBrowser', 'unknown', 'checkEmail',
    ];
    for (const locale of ['ru', 'en', 'ka']) {
      const m = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8'));
      for (const k of keys) expect(m.authErrors?.[k], `${locale}.${k}`).toBeTruthy();
    }
  });
});
