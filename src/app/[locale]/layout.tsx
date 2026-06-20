// ============================================
// [locale]/layout.tsx
// TbiliDog — Localized Root Layout
// ============================================

import type { Metadata, Viewport } from 'next';
import { Nunito } from 'next/font/google';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { locales, type Locale } from '@/i18n/config';
import AuthProvider from '@/components/AuthProvider';
import '../globals.css';

// Font - Nunito is soft, rounded, and highly readable
const nunito = Nunito({
  subsets: ['latin', 'cyrillic'],
  display: 'swap',
  variable: '--font-nunito',
  weight: ['400', '500', '600', '700', '800'],
});

// Metadata
export const metadata: Metadata = {
  // Base URL for resolving canonical/OG/Twitter image URLs.
  metadataBase: new URL('https://tbilidog.ge'),
  title: {
    template: '%s | TbiliDog',
    default: 'TbiliDog — Dog Hotel in Tbilisi',
  },
  description: 'Premium dog boarding in Tbilisi with home atmosphere. Individual approach, 3 walks per day, daily photo reports.',
  keywords: ['dog boarding', 'dog hotel', 'Tbilisi', 'pet sitting', 'Georgia'],
  authors: [{ name: 'TbiliDog' }],
  openGraph: {
    title: 'TbiliDog — Cozy Dog Hotel in Tbilisi',
    description: 'Dog boarding with home atmosphere. Book a spot for your pet!',
    type: 'website',
    siteName: 'TbiliDog',
    images: ['/og-image.jpg'],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'TbiliDog — Dog Hotel',
    description: 'Dog boarding in Tbilisi',
  },
  robots: {
    index: true,
    follow: true,
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  themeColor: '#f97316',
};

// Generate static params for all locales
export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

interface LocaleLayoutProps {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}

export default async function LocaleLayout({
  children,
  params,
}: LocaleLayoutProps) {
  const { locale } = await params;

  // Validate locale
  if (!locales.includes(locale as Locale)) {
    notFound();
  }

  // Enable static rendering
  setRequestLocale(locale);

  // Get messages for this locale
  const messages = await getMessages();

  return (
    <html lang={locale} className={nunito.variable}>
      <head>
        <link rel="icon" href="/favicon.ico" sizes="any" />
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
      </head>
      <body className={`${nunito.className} antialiased bg-pattern`}>
        <NextIntlClientProvider messages={messages}>
          <AuthProvider>
            {children}
          </AuthProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
