// ============================================
// [locale]/page.tsx
// TbiliDog — Main Page
// ============================================

import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { setRequestLocale } from 'next-intl/server';
import { MapPin, Phone, Instagram, Heart, Star, Shield, Clock, Send, CalendarCheck, MessageCircle, Camera, ClipboardCheck, PawPrint } from 'lucide-react';
import BookingForm from '@/components/BookingForm';
import LanguageSwitcher from '@/components/LanguageSwitcher';
import MobileMenu from '@/components/MobileMenu';
import ReviewsCarousel from '@/components/ReviewsCarousel';
import PriceList from '@/components/PriceList';
import { Link } from '@/i18n/routing';
import { getPricingConfig, getAppSettings, getServices, getReviews, getPricePeriods, type AppSettings, type ServiceRow, type ReviewRow } from '@/lib/settings';
import type { PricePeriod } from '@/lib/pricing-calc';
import type { PricingConfig } from '@/config/pricing';

interface PageProps {
  params: Promise<{ locale: string }>;
}

// ISR: re-render at most once per minute so admin price/contact edits
// appear on the (otherwise static) landing page without a redeploy.
export const revalidate = 60;

export default async function HomePage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const [pricing, settings, services, reviews, periods] = await Promise.all([
    getPricingConfig(),
    getAppSettings(),
    getServices(),
    getReviews(),
    getPricePeriods(),
  ]);

  return (
    <HomePageContent
      pricing={pricing}
      settings={settings}
      services={services}
      reviews={reviews}
      periods={periods}
    />
  );
}

function HomePageContent({
  pricing,
  settings,
  services,
  reviews,
  periods,
}: {
  pricing: PricingConfig;
  settings: AppSettings;
  services: ServiceRow[];
  reviews: ReviewRow[];
  periods: PricePeriod[];
}) {
  const t = useTranslations();
  const TELEGRAM_BOT_LINK = `https://t.me/${settings.contactTelegram}`;
  const phoneHref = `tel:${settings.contactPhone.replace(/\s/g, '')}`;
  const instagramUrl = `https://instagram.com/${settings.contactInstagram}`;

  // Structured data — lets Google show the business as a local result
  // (name, location, hours, contacts) and enables rich snippets.
  const reviewCount = reviews.length;
  const avgRating =
    reviewCount > 0 ? reviews.reduce((s, r) => s + r.rating, 0) / reviewCount : 0;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'AnimalCareService',
    name: t('common.brandName'),
    description: t('meta.description'),
    url: 'https://tbilidog.ge',
    telephone: settings.contactPhone,
    image: 'https://tbilidog.ge/opengraph-image',
    address: {
      '@type': 'PostalAddress',
      addressLocality: 'Tbilisi',
      addressCountry: 'GE',
    },
    areaServed: 'Tbilisi, Georgia',
    openingHours: 'Mo-Su 10:00-20:00',
    priceRange: '$$',
    sameAs: [instagramUrl, TELEGRAM_BOT_LINK],
    // Star ratings in search results — only when there are real reviews.
    ...(reviewCount > 0
      ? {
          aggregateRating: {
            '@type': 'AggregateRating',
            ratingValue: avgRating.toFixed(1),
            reviewCount,
          },
          review: reviews.slice(0, 10).map((r) => ({
            '@type': 'Review',
            author: { '@type': 'Person', name: r.author },
            reviewRating: { '@type': 'Rating', ratingValue: r.rating, bestRating: 5 },
            reviewBody: r.text,
          })),
        }
      : {}),
  };

  return (
    <div className="min-h-screen bg-pattern">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      {/* ============================================ */}
      {/* HEADER */}
      {/* ============================================ */}
      <header className="sticky top-0 z-50 glass border-b border-orange-100">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            {/* Logo */}
            <Link href="/" className="flex items-center gap-2 group">
              <div className="w-10 h-10 bg-gradient-to-br from-orange-400 to-amber-500 rounded-xl flex items-center justify-center shadow-lg shadow-orange-200 group-hover:shadow-orange-300 transition-shadow">
                <span className="text-white text-xl">🐕</span>
              </div>
              <div>
                <span className="block font-bold text-gray-900 text-lg leading-tight">
                  {t('common.brandName')}
                </span>
                <p className="text-xs text-gray-500 flex items-center gap-1">
                  <MapPin className="w-3 h-3" />
                  {t('common.location')}
                </p>
              </div>
            </Link>

            {/* Right side: Language + Auth + Contact */}
            <div className="flex items-center gap-2 sm:gap-3">
              <LanguageSwitcher />

              {/* Desktop Navigation */}
              <Link
                href="/dashboard"
                className="hidden md:flex items-center gap-2 px-4 py-2 text-sm font-medium text-gray-700 hover:text-orange-600 transition-colors"
              >
                {t('nav.dashboard')}
              </Link>

              {/* Telegram Support Button */}
              <a
                href={TELEGRAM_BOT_LINK}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center w-10 h-10 bg-[#229ED9] hover:bg-[#1a8bc7] rounded-xl transition-colors shadow-sm"
                aria-label="Telegram Support"
              >
                <Send className="w-5 h-5 text-white" />
              </a>

              <a
                href={phoneHref}
                className="hidden sm:flex items-center gap-2 px-4 py-2 bg-orange-50 hover:bg-orange-100 rounded-xl transition-colors"
              >
                <Phone className="w-4 h-4 text-orange-500" />
                <span className="text-sm font-medium text-orange-700">
                  {settings.contactPhone}
                </span>
              </a>

              {/* Mobile Menu */}
              <MobileMenu variant="landing" phone={settings.contactPhone} />
            </div>
          </div>
        </div>
      </header>

      {/* ============================================ */}
      {/* HERO SECTION */}
      {/* ============================================ */}
      <section className="relative overflow-hidden">
        {/* Background decoration */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div className="absolute -top-40 -right-40 w-96 h-96 bg-gradient-to-br from-orange-200/40 to-amber-200/40 rounded-full blur-3xl" />
          <div className="absolute -bottom-20 -left-20 w-72 h-72 bg-gradient-to-tr from-sage-100/50 to-orange-100/50 rounded-full blur-3xl" />
        </div>

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 pb-8 md:pt-20 md:pb-12">
          <div className="text-center max-w-3xl mx-auto mb-12">
            {/* Announcement badge — admin-editable; hidden when empty */}
            {settings.announcement.trim() && (
              <div className="inline-flex items-center gap-2 px-4 py-2 bg-white rounded-full shadow-md mb-6 max-w-[calc(100vw-2rem)] sm:max-w-2xl">
                <span className="flex h-2 w-2 relative shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-sage-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-sage-500"></span>
                </span>
                <span className="text-sm text-gray-600 break-words">
                  {settings.announcement}
                </span>
              </div>
            )}

            {/* Headline — single page <h1> with the primary keyword */}
            <h1 className="text-4xl sm:text-5xl md:text-6xl font-bold text-gradient mb-6 leading-tight">
              {t('hero.title')}{' '}
              {t('hero.titleHighlight')}
            </h1>

            {/* Subheadline */}
            <p className="text-lg sm:text-xl text-gray-600 mb-8 max-w-2xl mx-auto">
              {t('hero.subtitle')}
            </p>

            {/* CTA buttons */}
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 mb-10">
              <a
                href="#booking"
                className="inline-flex w-full sm:w-auto items-center justify-center gap-2 px-8 py-4 bg-gradient-to-br from-orange-400 to-amber-500 text-white font-semibold rounded-2xl shadow-lg shadow-orange-200 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-xl hover:shadow-orange-300 active:translate-y-0 active:scale-[0.98]"
              >
                <CalendarCheck className="w-5 h-5" />
                {t('hero.ctaPrimary')}
              </a>
              <a
                href={TELEGRAM_BOT_LINK}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex w-full sm:w-auto items-center justify-center gap-2 px-8 py-4 bg-white/70 backdrop-blur-md border border-white/50 text-gray-700 font-semibold rounded-2xl shadow-md transition-all duration-200 hover:-translate-y-0.5 hover:bg-white/85 hover:shadow-lg active:translate-y-0 active:scale-[0.98]"
              >
                <Send className="w-5 h-5 text-[#229ED9]" />
                {t('hero.ctaSecondary')}
              </a>
            </div>

            {/* Trust badges */}
            <div className="flex flex-wrap items-center justify-center gap-6 text-sm text-gray-500">
              <div className="flex items-center gap-2">
                <Shield className="w-5 h-5 text-orange-400" />
                <span>{t('hero.trustBadges.safety')}</span>
              </div>
              <div className="flex items-center gap-2">
                <Heart className="w-5 h-5 text-orange-400" />
                <span>{t('hero.trustBadges.care')}</span>
              </div>
              <div className="flex items-center gap-2">
                <Star className="w-5 h-5 text-orange-400" />
                <span>{t('hero.trustBadges.experience')}</span>
              </div>
              <div className="flex items-center gap-2">
                <Clock className="w-5 h-5 text-orange-400" />
                <span>{t('hero.trustBadges.flexible')}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ============================================ */}
      {/* FEATURES SECTION (+ personal note as intro) */}
      {/* ============================================ */}
      <section id="about" className="py-16 scroll-mt-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="mb-12">
            <h3 className="text-2xl md:text-3xl font-bold text-gray-900 mb-4 text-center">
              {t('features.title')}
            </h3>
            {/* Personal note — the "why home boarding" argument (trust anchor) */}
            <div className="max-w-3xl mx-auto bg-white/70 backdrop-blur-md border border-white/50 rounded-3xl shadow-md px-6 py-8 md:px-10 md:py-10 text-left sm:text-center space-y-3">
              <p className="text-base md:text-lg text-gray-700 leading-relaxed">
                {t('about.text1')}
              </p>
              <p className="text-base md:text-lg text-gray-700 leading-relaxed">
                {t('about.text2')}
              </p>
              <p className="font-script text-4xl md:text-5xl text-orange-500 pt-4 text-right pr-2 leading-tight">
                {t('about.signature')}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
            {/* Feature 1 */}
            <div className="bg-white/70 backdrop-blur-md border border-white/50 rounded-3xl p-6 text-center hover:bg-white/85 hover:-translate-y-1 hover:shadow-lg transition-all duration-300">
              <div className="relative w-full aspect-[3/2] mb-5 rounded-2xl overflow-hidden bg-white shadow-sm">
                <Image
                  src="/images/feature-home.webp"
                  alt={t('features.homeComfort.title')}
                  fill
                  sizes="(max-width: 768px) 100vw, 360px"
                  className="object-cover"
                />
              </div>
              <h4 className="font-bold text-gray-900 mb-2">{t('features.homeComfort.title')}</h4>
              <p className="text-sm text-gray-600">
                {t('features.homeComfort.description')}
              </p>
            </div>

            {/* Feature 2 */}
            <div className="bg-white/70 backdrop-blur-md border border-white/50 rounded-3xl p-6 text-center hover:bg-white/85 hover:-translate-y-1 hover:shadow-lg transition-all duration-300">
              <div className="relative w-full aspect-[3/2] mb-5 rounded-2xl overflow-hidden bg-white shadow-sm">
                <Image
                  src="/images/feature-walks.webp"
                  alt={t('features.natureWalks.title')}
                  fill
                  sizes="(max-width: 768px) 100vw, 360px"
                  className="object-cover"
                />
              </div>
              <h4 className="font-bold text-gray-900 mb-2">{t('features.natureWalks.title')}</h4>
              <p className="text-sm text-gray-600">
                {t('features.natureWalks.description')}
              </p>
            </div>

            {/* Feature 3 */}
            <div className="bg-white/70 backdrop-blur-md border border-white/50 rounded-3xl p-6 text-center hover:bg-white/85 hover:-translate-y-1 hover:shadow-lg transition-all duration-300">
              <div className="relative w-full aspect-[3/2] mb-5 rounded-2xl overflow-hidden bg-white shadow-sm">
                <Image
                  src="/images/feature-photos.webp"
                  alt={t('features.dailyPhotos.title')}
                  fill
                  sizes="(max-width: 768px) 100vw, 360px"
                  className="object-cover"
                />
              </div>
              <h4 className="font-bold text-gray-900 mb-2">{t('features.dailyPhotos.title')}</h4>
              <p className="text-sm text-gray-600">
                {t('features.dailyPhotos.description')}
              </p>
            </div>

            {/* Feature 4 — dog trainer */}
            <div className="bg-white/70 backdrop-blur-md border border-white/50 rounded-3xl p-6 text-center hover:bg-white/85 hover:-translate-y-1 hover:shadow-lg transition-all duration-300">
              <div className="relative w-full aspect-[3/2] mb-5 rounded-2xl overflow-hidden bg-white shadow-sm">
                <Image
                  src="/images/feature-trainer.webp"
                  alt={t('features.trainer.title')}
                  fill
                  sizes="(max-width: 768px) 100vw, 360px"
                  className="object-cover"
                />
              </div>
              <h4 className="font-bold text-gray-900 mb-2">{t('features.trainer.title')}</h4>
              <p className="text-sm text-gray-600">
                {t('features.trainer.description')}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ============================================ */}
      {/* HOW IT WORKS SECTION */}
      {/* ============================================ */}
      <section className="py-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-12">
            <h3 className="text-2xl font-bold text-gray-900 mb-2">
              {t('howItWorks.title')}
            </h3>
            <p className="text-gray-500">{t('howItWorks.subtitle')}</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-8">
            {/* Step 1 */}
            <div className="text-center">
              <div className="relative w-20 h-20 mx-auto mb-5 rounded-2xl bg-gradient-to-br from-orange-400 to-amber-500 text-white flex items-center justify-center shadow-lg shadow-orange-200">
                <MessageCircle className="w-9 h-9" />
                <span className="absolute -top-2 -right-2 w-7 h-7 rounded-full bg-white text-orange-600 text-sm font-bold flex items-center justify-center shadow-md">1</span>
              </div>
              <h4 className="text-lg font-bold text-gray-900 mb-2">{t('howItWorks.step1Title')}</h4>
              <p className="text-base text-gray-600 leading-relaxed">{t('howItWorks.step1Desc')}</p>
            </div>

            {/* Step 2 */}
            <div className="text-center">
              <div className="relative w-20 h-20 mx-auto mb-5 rounded-2xl bg-gradient-to-br from-orange-400 to-amber-500 text-white flex items-center justify-center shadow-lg shadow-orange-200">
                <ClipboardCheck className="w-9 h-9" />
                <span className="absolute -top-2 -right-2 w-7 h-7 rounded-full bg-white text-orange-600 text-sm font-bold flex items-center justify-center shadow-md">2</span>
              </div>
              <h4 className="text-lg font-bold text-gray-900 mb-2">{t('howItWorks.step2Title')}</h4>
              <p className="text-base text-gray-600 leading-relaxed">{t('howItWorks.step2Desc')}</p>
            </div>

            {/* Step 3 */}
            <div className="text-center">
              <div className="relative w-20 h-20 mx-auto mb-5 rounded-2xl bg-gradient-to-br from-orange-400 to-amber-500 text-white flex items-center justify-center shadow-lg shadow-orange-200">
                <PawPrint className="w-9 h-9" />
                <span className="absolute -top-2 -right-2 w-7 h-7 rounded-full bg-white text-orange-600 text-sm font-bold flex items-center justify-center shadow-md">3</span>
              </div>
              <h4 className="text-lg font-bold text-gray-900 mb-2">{t('howItWorks.step3Title')}</h4>
              <p className="text-base text-gray-600 leading-relaxed">{t('howItWorks.step3Desc')}</p>
            </div>

            {/* Step 4 */}
            <div className="text-center">
              <div className="relative w-20 h-20 mx-auto mb-5 rounded-2xl bg-gradient-to-br from-orange-400 to-amber-500 text-white flex items-center justify-center shadow-lg shadow-orange-200">
                <Camera className="w-9 h-9" />
                <span className="absolute -top-2 -right-2 w-7 h-7 rounded-full bg-white text-orange-600 text-sm font-bold flex items-center justify-center shadow-md">4</span>
              </div>
              <h4 className="text-lg font-bold text-gray-900 mb-2">{t('howItWorks.step4Title')}</h4>
              <p className="text-base text-gray-600 leading-relaxed">{t('howItWorks.step4Desc')}</p>
            </div>
          </div>
        </div>
      </section>

      {/* ============================================ */}
      {/* PRICES SECTION */}
      {/* ============================================ */}
      <PriceList
        pricing={pricing}
        services={services}
        pricingMode={settings.pricingMode}
        weekDiscount={pricing.discounts.weekDiscount}
        hasSeasonalPeriods={periods.length > 0}
      />

      {/* ============================================ */}
      {/* REVIEWS SECTION */}
      {/* ============================================ */}
      <ReviewsCarousel
        reviews={reviews}
        title={t('reviews.title')}
        subtitle={t('reviews.subtitle')}
      />

      {/* ============================================ */}
      {/* BOOKING SECTION */}
      {/* ============================================ */}
      <section id="booking" className="relative pb-20 scroll-mt-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          {/* Section header */}
          <div className="text-center mb-8">
            <h3 className="text-2xl font-bold text-gray-900 mb-2">
              {t('booking.title')}
            </h3>
            <p className="text-gray-500">{t('booking.subtitle')}</p>
          </div>

          {/* Booking Form */}
          <BookingForm pricing={pricing} services={services} pricingMode={settings.pricingMode} periods={periods} />
        </div>
      </section>

      {/* ============================================ */}
      {/* FOOTER */}
      {/* ============================================ */}
      <footer className="bg-gray-900 text-white py-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 mb-8">
            {/* Brand */}
            <div>
              <div className="flex items-center gap-2 mb-4">
                <div className="w-10 h-10 bg-gradient-to-br from-orange-400 to-amber-500 rounded-xl flex items-center justify-center">
                  <span className="text-xl">🐕</span>
                </div>
                <span className="font-bold text-xl">{t('common.brandName')}</span>
              </div>
              <p className="text-gray-400 text-sm">
                {t('footer.description')}
              </p>
            </div>

            {/* Contact */}
            <div>
              <h5 className="font-semibold mb-4">{t('footer.contacts')}</h5>
              <ul className="space-y-2 text-sm text-gray-400">
                <li className="flex items-center gap-2">
                  <Phone className="w-4 h-4" />
                  <a href={phoneHref} className="hover:text-orange-400 transition-colors">
                    {settings.contactPhone}
                  </a>
                </li>
                <li className="flex items-center gap-2">
                  <MapPin className="w-4 h-4" />
                  <span>{t('common.location')}, Georgia</span>
                </li>
                <li className="flex items-center gap-2">
                  <Instagram className="w-4 h-4" />
                  <a href={instagramUrl} className="hover:text-orange-400 transition-colors">
                    @{settings.contactInstagram}
                  </a>
                </li>
                <li className="flex items-center gap-2">
                  <Send className="w-4 h-4" />
                  <a
                    href={TELEGRAM_BOT_LINK}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-[#229ED9] transition-colors"
                  >
                    Telegram
                  </a>
                </li>
              </ul>
            </div>

            {/* Hours */}
            <div>
              <h5 className="font-semibold mb-4">{t('footer.hours')}</h5>
              <ul className="space-y-2 text-sm text-gray-400">
                <li>{t('footer.checkInHours')}</li>
                <li>{t('footer.checkOutHours')}</li>
                <li className="text-sage-400">{t('footer.supervision')}</li>
              </ul>
            </div>
          </div>

          {/* Bottom */}
          <div className="pt-8 border-t border-gray-800 flex flex-col sm:flex-row items-center justify-between gap-4">
            <p className="text-sm text-gray-500">
              © 2025 {t('common.brandName')}. {t('footer.rights')}.
            </p>
            <p className="text-sm text-gray-500 flex items-center gap-1">
              {t('footer.madeWith')} <Heart className="w-4 h-4 text-red-500 fill-red-500" /> {t('footer.inTbilisi')}
            </p>
          </div>
        </div>
      </footer>

      {/* ============================================ */}
      {/* FLOATING TELEGRAM BUTTON (FAB) */}
      {/* ============================================ */}
      <a
        href={TELEGRAM_BOT_LINK}
        target="_blank"
        rel="noopener noreferrer"
        className="fixed bottom-6 right-6 z-50 flex items-center justify-center w-14 h-14 bg-[#229ED9] hover:bg-[#1a8bc7] rounded-full shadow-lg hover:shadow-xl transition-all duration-300 hover:scale-110 group"
        aria-label="Contact us on Telegram"
      >
        <Send className="w-6 h-6 text-white group-hover:rotate-12 transition-transform" />
        {/* Pulse animation */}
        <span className="absolute inset-0 rounded-full bg-[#229ED9] animate-ping opacity-25"></span>
      </a>
    </div>
  );
}
