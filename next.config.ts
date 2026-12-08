// ============================================
// Next.js Configuration
// ============================================

import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';
import { withBotId } from 'botid/next/config';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const nextConfig: NextConfig = {
  // Strict mode for better React development
  reactStrictMode: true,

  // Image optimization
  images: {
    remotePatterns: [
      // Supabase Cloud storage
      {
        protocol: 'https',
        hostname: '**.supabase.co',
      },
      // Local / self-hosted Supabase storage (supabase start)
      {
        protocol: 'http',
        hostname: '127.0.0.1',
        port: '54321',
      },
      {
        protocol: 'http',
        hostname: 'localhost',
        port: '54321',
      },
    ],
  },

  // Headers for security
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'X-Frame-Options',
            value: 'DENY',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          // Force HTTPS for ~180 days (the site is HTTPS-only on Vercel).
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=15552000; includeSubDomains',
          },
          // Disable powerful browser features the app does not use.
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()',
          },
        ],
      },
    ];
  },
};

// withBotId adds the same-origin proxy rewrites for Vercel BotID (anti-spam on
// the booking forms, see src/lib/form-guard.ts). Its path also needs to be
// excluded from the i18n middleware (src/middleware.ts matcher).
export default withBotId(withNextIntl(nextConfig));
