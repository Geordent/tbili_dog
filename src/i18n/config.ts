// ============================================
// i18n Configuration
// ============================================

export const locales = ['en', 'ru', 'ka'] as const;
export type Locale = (typeof locales)[number];

export const defaultLocale: Locale = 'ru';

export const localeNames: Record<Locale, string> = {
  en: 'English',
  ru: 'Русский',
  ka: 'ქართული',
};

export const localeFlags: Record<Locale, string> = {
  en: '🇬🇧',
  ru: '🇷🇺',
  ka: '🇬🇪',
};

// Short labels for the language switcher button (native script for Georgian).
export const localeShort: Record<Locale, string> = {
  en: 'EN',
  ru: 'RU',
  ka: 'ქა',
};
