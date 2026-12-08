// Where to send the person after login / registration / OAuth callback.
// Only internal same-origin paths are allowed (no "//evil.com", no
// "https://..."), otherwise the login page would be an open redirect.

const SAFE_PATH = /^\/(?!\/)[\w\-/?=&.%]*$/;

export function safeReturnTo(raw: string | null | undefined): string | null {
  if (!raw || raw.length > 200) return null;
  return SAFE_PATH.test(raw) ? raw : null;
}

/** Query flag the booking form looks for after the person comes back. */
export const RESUME_PARAM = 'resume';

/** Current page + resume flag, e.g. "/?resume=1" or "/en?resume=1". */
export function bookingReturnPath(pathname: string): string {
  const path = safeReturnTo(pathname) && !pathname.includes('?') ? pathname : '/';
  return `${path}?${RESUME_PARAM}=1`;
}
