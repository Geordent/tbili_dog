// ============================================
// Next.js Proxy (was middleware.ts; renamed in Next 16, same behaviour)
// Handles i18n routing and Supabase auth session refresh
// ============================================

import createMiddleware from 'next-intl/middleware';
import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { routing } from './i18n/routing';

// i18n handler from next-intl (its API is still called "middleware")
const intlMiddleware = createMiddleware(routing);

export async function proxy(request: NextRequest) {
  // First, handle Supabase auth session refresh
  let supabaseResponse = NextResponse.next({
    request,
  });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({
            request,
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Refresh session if expired
  await supabase.auth.getUser();

  // Then handle i18n
  const intlResponse = intlMiddleware(request);

  // Merge cookies from both responses
  supabaseResponse.cookies.getAll().forEach((cookie) => {
    intlResponse.cookies.set(cookie.name, cookie.value);
  });

  return intlResponse;
}

export const config = {
  matcher: [
    // Match all pathnames except for:
    // - API routes
    // - Auth callback (OAuth)
    // - _next (Next.js internals)
    // - Static files with extensions
    // - Vercel BotID proxy path (rewritten to Vercel in next.config.ts)
    '/((?!api|auth/callback|_next|149e9513-01fa-4fb0-aad4-566afd725d1b|.*\\..*).*)',
  ],
};
