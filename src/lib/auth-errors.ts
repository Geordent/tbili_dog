// Map Supabase Auth errors to translation keys (messages/*.json -> authErrors.*).
// Supabase returns English technical texts ("Error sending confirmation email",
// "User already registered"); clients saw them as-is. Prefer the stable `code`,
// fall back to the message for older servers.

export type AuthErrorKey =
  | 'emailTaken'
  | 'weakPassword'
  | 'invalidEmail'
  | 'emailSendFailed'
  | 'tooManyAttempts'
  | 'invalidCredentials'
  | 'emailNotConfirmed'
  | 'signupDisabled'
  | 'captchaFailed'
  | 'openInBrowser'
  | 'unknown';

export function authErrorKey(err: { code?: string | null; message?: string | null; status?: number } | null | undefined): AuthErrorKey {
  if (!err) return 'unknown';
  const code = (err.code || '').toLowerCase();
  const msg = (err.message || '').toLowerCase();

  // Google sign-in started in one browser (e.g. Telegram's) and finished in another.
  if (code === 'pkce_code_verifier_not_found' || msg.includes('code verifier')) return 'openInBrowser';
  if (code === 'captcha_failed' || msg.includes('captcha')) return 'captchaFailed';
  if (code === 'user_already_exists' || code === 'email_exists' || msg.includes('already registered')) {
    return 'emailTaken';
  }
  if (code === 'weak_password' || msg.includes('password should')) return 'weakPassword';
  if (code === 'email_address_invalid' || msg.includes('invalid format') || msg.includes('is invalid')) {
    return 'invalidEmail';
  }
  if (
    code === 'email_address_not_authorized' ||
    msg.includes('sending confirmation') ||
    msg.includes('sending email') ||
    msg.includes('not authorized')
  ) {
    return 'emailSendFailed';
  }
  if (code.startsWith('over_') || err.status === 429 || msg.includes('rate limit')) return 'tooManyAttempts';
  if (code === 'invalid_credentials' || msg.includes('invalid login credentials')) return 'invalidCredentials';
  if (code === 'email_not_confirmed' || msg.includes('email not confirmed')) return 'emailNotConfirmed';
  if (code === 'signup_disabled' || code === 'email_provider_disabled' || msg.includes('signups not allowed')) {
    return 'signupDisabled';
  }
  return 'unknown';
}
