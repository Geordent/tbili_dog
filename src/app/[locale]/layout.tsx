// ============================================
// [locale]/layout.tsx
// TbiliDog — Localized Root Layout
// ============================================

import type { Metadata, Viewport } from 'next';
import { Nunito, Marck_Script, Noto_Sans_Georgian } from 'next/font/google';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations, setRequestLocale } from 'next-intl/server';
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

// Elegant cursive accent for the personal-note signature (Latin + Cyrillic;
// Georgian has no real calligraphic web font, so the ka signature uses the
// Latin brand name "TbiliDog" which renders in this script gracefully).
const script = Marck_Script({
  subsets: ['latin', 'cyrillic'],
  display: 'swap',
  variable: '--font-script',
  weight: ['400'],
});

// Nunito has no Georgian glyphs, so Georgian text would fall back to a small,
// cramped system font. Noto Sans Georgian gives the ka locale a proper,
// well-proportioned face (applied via html[lang="ka"] in globals.css).
const georgian = Noto_Sans_Georgian({
  subsets: ['georgian'],
  display: 'swap',
  variable: '--font-georgian',
  weight: ['400', '500', '600', '700', '800'],
});

// Maps our locale codes to OpenGraph `og:locale` values.
const OG_LOCALE: Record<string, string> = {
  ru: 'ru_RU',
  en: 'en_US',
  ka: 'ka_GE',
};

// Per-locale path (default locale `ru` has no prefix — matches localePrefix: 'as-needed').
function localePath(locale: string) {
  return locale === 'ru' ? '/' : `/${locale}`;
}

// Per-locale metadata: title/description/keywords come from messages/{locale}.json,
// hreflang `alternates.languages` tells Google these are the same page in 3 languages.
// The OG/Twitter image is supplied by the file-based `opengraph-image` convention.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'meta' });

  return {
    // Base URL for resolving canonical/OG/Twitter image URLs.
    metadataBase: new URL('https://tbilidog.ge'),
    title: {
      template: '%s | TbiliDog',
      default: t('title'),
    },
    description: t('description'),
    keywords: t('keywords').split(',').map((k) => k.trim()),
    authors: [{ name: 'TbiliDog' }],
    verification: { yandex: '04d414e848a91227' },
    alternates: {
      canonical: localePath(locale),
      languages: {
        ru: '/',
        en: '/en',
        ka: '/ka',
        'x-default': '/',
      },
    },
    openGraph: {
      title: t('ogTitle'),
      description: t('ogDescription'),
      type: 'website',
      siteName: 'TbiliDog',
      locale: OG_LOCALE[locale] ?? 'ru_RU',
      url: localePath(locale),
    },
    twitter: {
      card: 'summary_large_image',
      title: t('ogTitle'),
      description: t('ogDescription'),
    },
    robots: {
      index: true,
      follow: true,
    },
  };
}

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
    <html lang={locale} className={`${nunito.variable} ${script.variable} ${georgian.variable}`}>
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
