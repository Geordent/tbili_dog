// ============================================
// BookingForm.tsx
// TbiliDog — Smart Booking Form with user/guest modes
// ============================================

'use client';

import { useState, useMemo, useEffect, useRef } from 'react';
import { useTranslations, useLocale } from 'next-intl';
import { useForm, type FieldErrors } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { DayPicker, DateRange } from 'react-day-picker';
import { ru, enUS, ka } from 'date-fns/locale';
import { format, differenceInDays, addMonths, parseISO } from 'date-fns';
import {
  Home,
  HeartHandshake,
  Scissors,
  Banknote,
  CreditCard,
  Dog,
  User,
  MessageSquare,
  Calendar,
  Loader2,
  CheckCircle2,
  PawPrint,
  AlertCircle,
  ChevronDown,
  Plus,

} from 'lucide-react';
import {
  PRICING,
  type PricingConfig,
  type ServiceType,
  type PaymentMethod,
  formatPrice,
} from '@/config/pricing';
import { quoteService, type PricePeriod } from '@/lib/pricing-calc';
import { bookingFormSchema, type BookingFormData } from '@/lib/validations';
import type { ServiceRow } from '@/lib/settings';
import type { Locale } from '@/i18n/config';
import { Link } from '@/i18n/routing';
import TelegramConnectNudge from '@/components/TelegramConnectNudge';
import VisitClock from '@/components/VisitClock';
import AuthPromptModal from '@/components/AuthPromptModal';
import { saveDraft, loadDraft, clearDraft } from '@/lib/booking-draft';
import { bookingReturnPath, RESUME_PARAM } from '@/lib/return-to';
import { validateSlots, formatHours, type VisitSlot } from '@/lib/visit-slots';

// ============================================
// TYPES
// ============================================

type FormStatus = 'idle' | 'loading' | 'success' | 'error';

interface UserProfile {
  id: string;
  full_name: string;
  phone: string;
  telegram_user_id?: number | null;
}

interface UserPet {
  id: string;
  name: string;
  breed: string | null;
  age: number | null;
}

// Date-fns locales map
const dateLocales: Record<Locale, typeof enUS> = {
  en: enUS,
  ru: ru,
  ka: ka,
};

// Price unit suffix on the service cards
const UNIT_SUFFIX: Record<'day' | 'hour' | 'once', Record<Locale, string>> = {
  day: { ru: '/день', en: '/day', ka: '/დღე' },
  hour: { ru: '/час', en: '/hour', ka: '/სთ' },
  once: { ru: '', en: '', ka: '' },
};

// Service icons
const ServiceIcons: Record<ServiceType, React.ReactNode> = {
  hotel: <Home className="w-5 h-5" />,
  daycare: <HeartHandshake className="w-5 h-5" />,
  grooming: <Scissors className="w-5 h-5" />,
};

// ============================================
// COMPONENT
// ============================================

export default function BookingForm({
  pricing = PRICING,
  services = [],
  pricingMode = 'fixed',
  periods = [],
}: {
  pricing?: PricingConfig;
  services?: ServiceRow[];
  pricingMode?: 'fixed' | 'on_request';
  /** Active seasonal discounts / markups (same data the server prices with). */
  periods?: PricePeriod[];
}) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const dateLocale = dateLocales[locale] || enUS;

  // User state (logged in or guest)
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [userPets, setUserPets] = useState<UserPet[]>([]);
  const [selectedPetId, setSelectedPetId] = useState<string>('');
  const [isLoadingUser, setIsLoadingUser] = useState(true);

  // Date range state
  const [dateRange, setDateRange] = useState<DateRange | undefined>();
  // Days closed by an admin: the only blocked days for home visits.
  const [closedDates, setClosedDates] = useState<Date[]>([]);
  // Home visits: visit times (same every day) and the compact date picker.
  const [visitSlots, setVisitSlots] = useState<VisitSlot[]>([]);
  const [showVisitDates, setShowVisitDates] = useState(false);
  const visitDatesRef = useRef<HTMLButtonElement>(null);

  // Form status
  const [status, setStatus] = useState<FormStatus>('idle');
  const [serverError, setServerError] = useState('');
  const [bookingRef, setBookingRef] = useState('');

  // React Hook Form with Zod
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
    reset,
  } = useForm<BookingFormData>({
    resolver: zodResolver(bookingFormSchema),
    defaultValues: {
      fullName: '',
      phone: '',
      petName: '',
      petBreed: '',
      serviceType: 'hotel',
      serviceTypes: ['hotel'],
      paymentMethod: 'cash',
      notes: '',
      startDate: '',
      endDate: '',
      totalPrice: 0,
    },
  });

  const serviceType = watch('serviceType');
  const watchedServiceTypes = watch('serviceTypes');
  // Memoized so the useMemo hooks below do not see a new array on every render.
  const serviceTypes = useMemo(() => watchedServiceTypes || [serviceType], [watchedServiceTypes, serviceType]);
  const paymentMethod = watch('paymentMethod');

  // Derived from DB-driven services: which to show + negotiable-price flags.
  const activeServiceIds = useMemo(
    () => new Set(services.filter((s) => s.active).map((s) => s.id)),
    [services]
  );
  const servicesOnRequest = useMemo(
    () => new Set(services.filter((s) => s.price_on_request).map((s) => s.id)),
    [services]
  );
  // "from X / day" display flag (price itself is unchanged).
  const servicesPriceFrom = useMemo(
    () => new Set(services.filter((s) => s.price_from).map((s) => s.id)),
    [services]
  );
  // Services to render. Fallback to all (from static pricing) if config is empty.
  const visibleServiceKeys = useMemo(() => {
    const all = Object.keys(pricing.services) as ServiceType[];
    return activeServiceIds.size === 0 ? all : all.filter((k) => activeServiceIds.has(k));
  }, [pricing.services, activeServiceIds]);
  // Whether the order should hide its price: global on_request mode, or ANY
  // selected service is flagged price-on-request.
  const selectedOnRequest =
    pricingMode === 'on_request' ||
    serviceTypes.some((s) => servicesOnRequest.has(s));

  // "Присмотр у вас дома" (id daycare): visits at the client's home, paid per
  // hour. Never together with boarding; dates + visit times instead of the
  // boarding calendar.
  const isVisits = serviceTypes.includes('daycare');
  const minVisitHours = pricing.services.daycare?.minDays ?? 1;
  const minVisitMinutes = pricing.services.daycare?.minVisitMinutes ?? 60;
  const slotsCheck = validateSlots(visitSlots, minVisitMinutes);
  const visitHours = slotsCheck.ok ? slotsCheck.hours : 0;

  // ============================================
  // FETCH USER DATA (if logged in)
  // ============================================

  // Shown after a guest's draft came back (see restoreDraft below).
  const [draftRestored, setDraftRestored] = useState(false);

  useEffect(() => {
    // A stale run (React dev runs effects twice, or the form unmounts) must not
    // overwrite the newer one, otherwise the restored pet was replaced by the
    // first saved pet.
    let cancelled = false;

    const fetchUserData = async () => {
      let signedIn = false;
      let profile: UserProfile | null = null;
      let pets: UserPet[] = [];
      try {
        const profileRes = await fetch('/api/profile');
        // 404: signed in, profile not created yet (fresh e-mail sign-up); the
        // booking API creates it from the name and phone in this form.
        if (profileRes.status === 404) signedIn = true;
        if (profileRes.ok) {
          profile = (await profileRes.json()).profile ?? null;
          if (profile) {
            signedIn = true;
            const petsRes = await fetch('/api/pets');
            if (petsRes.ok) pets = (await petsRes.json()).pets || [];
          }
        }
      } catch {
        // network error: continue as a guest
      }
      if (cancelled) return;

      setIsLoggedIn(signedIn);
      setUserProfile(profile);
      setUserPets(pets);
      if (profile) {
        setValue('fullName', profile.full_name || '');
        setValue('phone', profile.phone || '');
      }
      if (pets.length > 0) {
        setSelectedPetId(pets[0].id);
        setValue('petName', pets[0].name);
        setValue('petBreed', pets[0].breed || '');
        setValue('petAge', pets[0].age?.toString() || '');
      }
      if (signedIn) restoreDraft(profile, pets);
      dropResumeFlag();
      setIsLoadingUser(false);
    };

    /** The form a guest filled before signing in (lib/booking-draft). */
    const restoreDraft = (profile: UserProfile | null, pets: UserPet[]) => {
      const d = loadDraft();
      if (!d) return;
      clearDraft();

      setValue('serviceTypes', d.serviceTypes);
      setValue('serviceType', d.serviceTypes[0]);
      setValue('paymentMethod', d.paymentMethod);
      setValue('notes', d.notes);
      // The profile wins; the draft fills only what the profile does not have.
      if (!profile?.full_name) setValue('fullName', d.fullName);
      if (!profile?.phone) setValue('phone', d.phone);

      const samePet = pets.find((p) => p.name.trim().toLowerCase() === d.petName.trim().toLowerCase());
      if (samePet) {
        setSelectedPetId(samePet.id);
        setValue('petName', samePet.name);
        setValue('petBreed', samePet.breed || '');
        setValue('petAge', samePet.age?.toString() || '');
      } else if (d.petName) {
        // A new pet: the booking API adds it to the profile.
        if (pets.length > 0) setSelectedPetId('new');
        setValue('petName', d.petName);
        setValue('petBreed', d.petBreed);
        setValue('petAge', d.petAge);
      }

      setDateRange({ from: parseISO(d.startDate), to: parseISO(d.endDate) });
      setVisitSlots(d.visitSlots);
      setDraftRestored(true);
      setTimeout(() => document.getElementById('booking')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300);
    };

    /** Remove "?resume=1" from the address bar. */
    const dropResumeFlag = () => {
      try {
        const url = new URL(window.location.href);
        if (!url.searchParams.has(RESUME_PARAM)) return;
        url.searchParams.delete(RESUME_PARAM);
        window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
      } catch {
        /* ignore */
      }
    };

    fetchUserData();
    return () => {
      cancelled = true;
    };
  }, [setValue]);

  // Guest pressed "Забронировать": the form is saved, ask to sign in.
  const [authPrompt, setAuthPrompt] = useState<string | null>(null);

  // ============================================
  // FETCH UNAVAILABLE DATES
  // ============================================

  useEffect(() => {
    const fetchUnavailableDates = async () => {
      try {
        const fromDate = new Date();
        const toDate = addMonths(fromDate, 3);

        const response = await fetch(
          `/api/availability?from=${format(fromDate, 'yyyy-MM-dd')}&to=${format(toDate, 'yyyy-MM-dd')}`
        );

        if (response.ok) {
          const data = await response.json();
          setClosedDates((data.closedDates ?? []).map((d: string) => new Date(d)));
        }
      } catch (error) {
        console.error('Failed to fetch availability:', error);
      }
    };

    fetchUnavailableDates();
  }, []);

  // ============================================
  // PET SELECTION HANDLER
  // ============================================

  const handlePetSelect = (petId: string) => {
    setSelectedPetId(petId);

    if (petId === 'new') {
      // User wants to add new pet info manually
      setValue('petName', '');
      setValue('petBreed', '');
      setValue('petAge', '');
    } else {
      const pet = userPets.find(p => p.id === petId);
      if (pet) {
        setValue('petName', pet.name);
        setValue('petBreed', pet.breed || '');
        setValue('petAge', pet.age?.toString() || '');
      }
    }
  };

  // ============================================
  // PRICE CALCULATION
  // ============================================

  const priceCalculation = useMemo(() => {
    if (!dateRange?.from || !dateRange?.to) {
      return null;
    }

    const start = format(dateRange.from, 'yyyy-MM-dd');
    const end = format(dateRange.to, 'yyyy-MM-dd');

    // Same quote the server stores (lib/pricing-calc): per-day seasonal
    // adjustments, then the week discount. Services flagged price-on-request
    // are excluded from the number (the order is shown as negotiable).
    const quotes = serviceTypes
      .filter((s) => !servicesOnRequest.has(s))
      .map((s) => quoteService(s, start, end, pricing, periods, { hoursPerDay: visitHours }));

    // Seasonal periods that touched the stay, merged across services.
    const seasons = new Map<string, { label: string; percent: number; days: number }>();
    for (const q of quotes) {
      for (const p of q.periods) {
        const prev = seasons.get(p.id);
        if (!prev || p.days > prev.days) seasons.set(p.id, { label: p.label, percent: p.percent, days: p.days });
      }
    }

    return {
      days: quotes[0]?.days ?? differenceInDays(dateRange.to, dateRange.from) + 1,
      quotes,
      seasons: [...seasons.values()],
      discount: quotes.reduce((sum, q) => sum + q.discount, 0),
      total: quotes.reduce((sum, q) => sum + q.total, 0),
    };
  }, [dateRange, serviceTypes, servicesOnRequest, pricing, periods, visitHours]);

  // Update form values when date range changes
  useEffect(() => {
    if (dateRange?.from && dateRange?.to) {
      setValue('startDate', format(dateRange.from, 'yyyy-MM-dd'));
      setValue('endDate', format(dateRange.to, 'yyyy-MM-dd'));
      setValue('totalPrice', priceCalculation?.total || 0);
    }
  }, [dateRange, priceCalculation, setValue]);

  // ============================================
  // FORM HANDLERS
  // ============================================

  // Toggle a service in the composite order. Keeps at least one selected and
  // mirrors the first element into serviceType for backward compatibility.
  const toggleService = (service: ServiceType) => {
    const current = serviceTypes;
    let next: ServiceType[];
    if (current.includes(service)) {
      next = current.filter((s) => s !== service);
      if (next.length === 0) next = [service]; // never empty
    } else {
      next = [...current, service];
      // Boarding and home visits exclude each other (the dog is either with
      // us or at its home).
      if (service === 'daycare') next = next.filter((s) => s !== 'hotel');
      if (service === 'hotel') next = next.filter((s) => s !== 'daycare');
    }
    setValue('serviceTypes', next, { shouldValidate: true });
    setValue('serviceType', next[0]);
  };

  const handlePaymentChange = (payment: PaymentMethod) => {
    setValue('paymentMethod', payment);
  };

  // Honeypot (anti-spam): hidden from people, simple bots fill it in.
  const honeypotRef = useRef<HTMLInputElement>(null);

  // Home visits: a review step before sending (dates, visits, hours, total).
  const [reviewData, setReviewData] = useState<BookingFormData | null>(null);
  const reviewedRef = useRef(false);

  const onSubmit = async (data: BookingFormData) => {
    // Guard against double submission (rapid clicks / Enter spam)
    if (status === 'loading') return;

    if (!dateRange?.from || !dateRange?.to) {
      setServerError(t('errors.selectDates'));
      setStatus('error');
      return;
    }

    if (isVisits && (!slotsCheck.ok || visitHours < minVisitHours)) {
      setServerError(
        !slotsCheck.ok ? t('visits.noTime') : t('visits.minHours', { hours: formatHours(minVisitHours, locale) })
      );
      setStatus('error');
      return;
    }

    // First press: show the review window; "Отправить заказ" sends for real.
    if (isVisits && !reviewedRef.current) {
      setServerError('');
      setReviewData(data);
      return;
    }
    reviewedRef.current = false;

    // Not signed in: keep everything in this browser and ask to sign in or
    // register; after that the form comes back filled (see RESTORE above).
    if (!isLoggedIn) {
      saveDraft({
        fullName: data.fullName,
        phone: data.phone,
        petName: data.petName,
        petBreed: data.petBreed || '',
        petAge: data.petAge || '',
        serviceTypes: data.serviceTypes,
        paymentMethod: data.paymentMethod,
        notes: data.notes || '',
        startDate: format(dateRange.from, 'yyyy-MM-dd'),
        endDate: format(dateRange.to, 'yyyy-MM-dd'),
        visitSlots: isVisits ? visitSlots : [],
      });
      setServerError('');
      setStatus('idle');
      setAuthPrompt(bookingReturnPath(window.location.pathname));
      return;
    }

    setStatus('loading');
    setServerError('');

    try {
      // Route the submission:
      //  • any negotiable-price order          -> /api/leads (a contact request)
      //  • fixed price                          -> /api/bookings
      // Guests never get here: they are asked to sign in first (above).
      const useLeads = selectedOnRequest;
      const endpoint = useLeads ? '/api/leads' : '/api/bookings';

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...data,
          startDate: format(dateRange.from, 'yyyy-MM-dd'),
          endDate: format(dateRange.to, 'yyyy-MM-dd'),
          totalPrice: priceCalculation?.total || 0,
          visitSlots: isVisits ? visitSlots : undefined,
          website: honeypotRef.current?.value ?? '',
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || t('errors.somethingWrong'));
      }

      setBookingRef(
        result.leadRef ||
          result.bookingRef ||
          (result.bookingId ? String(result.bookingId).slice(0, 8).toUpperCase() : '')
      );
      setStatus('success');
    } catch (error) {
      console.error('Submit error:', error);
      setServerError(
        error instanceof Error ? error.message : t('errors.somethingWrong')
      );
      setStatus('error');
    }
  };

  // Some field is not filled: name the fields next to the button and bring
  // the first one into view (before, the message appeared in the other
  // column or far below and the button looked dead).
  const onInvalid = (errs: FieldErrors<BookingFormData>) => {
    const order: (keyof BookingFormData)[] = ['serviceTypes', 'startDate', 'endDate', 'petName', 'fullName', 'phone', 'notes'];
    const missing = order.filter((k) => errs[k]);
    const labels: Partial<Record<keyof BookingFormData, string>> = {
      petName: t('booking.petName'),
      fullName: t('booking.yourName'),
      phone: t('booking.phone'),
      startDate: t('success.dates'),
      endDate: t('success.dates'),
      notes: t('booking.comment'),
    };
    const names = [...new Set(missing.map((k) => labels[k]).filter(Boolean))];
    setServerError(names.length ? t('errors.fillMissing', { fields: names.join(', ') }) : t('errors.somethingWrong'));
    setStatus('error');
    const first = missing[0];
    const el = first
      ? document.querySelector<HTMLElement>(`[name="${first}"]:not([type="hidden"])`)
      : null;
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => el.focus({ preventScroll: true }), 400);
    }
  };

  const handleReset = () => {
    setStatus('idle');
    setDateRange(undefined);
    setServerError('');
    setBookingRef('');
    reset();

    // Re-fill user data if logged in
    if (userProfile) {
      setValue('fullName', userProfile.full_name);
      setValue('phone', userProfile.phone);
    }
    if (userPets.length > 0) {
      setSelectedPetId(userPets[0].id);
      setValue('petName', userPets[0].name);
      setValue('petBreed', userPets[0].breed || '');
      setValue('petAge', userPets[0].age?.toString() || '');
    }
  };

  // ============================================
  // LOADING STATE
  // ============================================

  if (isLoadingUser) {
    return (
      <div className="flex items-center justify-center p-12">
        <Loader2 className="w-8 h-8 text-primary-500 animate-spin" />
      </div>
    );
  }

  // ============================================
  // SUCCESS STATE
  // ============================================

  if (status === 'success') {
    return (
      <div className="bg-white/80 backdrop-blur-md border border-white/50 rounded-3xl shadow-lg p-8 md:p-12 text-center animate-fade-in">
        <div className="w-20 h-20 bg-sage-100 rounded-full flex items-center justify-center mx-auto mb-6">
          <CheckCircle2 className="w-10 h-10 text-sage-500" />
        </div>
        <h3 className="text-2xl font-bold text-gray-900 mb-3">
          {t('success.title')}
        </h3>
        <p className="text-gray-600 mb-6 max-w-md mx-auto">
          {t('success.message')}
        </p>
        <div className="bg-orange-50 rounded-2xl p-4 mb-6">
          {bookingRef && (
            <p className="text-sm text-orange-800 mb-1">
              <strong>{t('success.bookingNumber')}:</strong> #{bookingRef}
            </p>
          )}
          <p className="text-sm text-orange-800">
            <strong>{t('success.dates')}:</strong>{' '}
            {dateRange?.from && format(dateRange.from, 'd MMMM', { locale: dateLocale })} -{' '}
            {dateRange?.to && format(dateRange.to, 'd MMMM yyyy', { locale: dateLocale })}
          </p>
          <p className="text-sm text-orange-800 mt-1">
            <strong>{t('success.pet')}:</strong> {watch('petName')}
          </p>
          <p className="text-lg font-bold text-orange-600 mt-2">
            {formatPrice(priceCalculation?.total || 0)}
          </p>
        </div>
        {/* The answer to this request goes to Telegram: ask to link it now. */}
        {isLoggedIn && !userProfile?.telegram_user_id && (
          <div className="mb-6 text-left max-w-md mx-auto">
            <TelegramConnectNudge variant="compact" />
          </div>
        )}
        <button
          onClick={handleReset}
          className="text-primary-500 hover:text-primary-600 font-medium transition-colors"
        >
          ← {t('success.newBooking')}
        </button>
      </div>
    );
  }

  // ============================================
  // MAIN FORM
  // ============================================

  return (
    <form onSubmit={handleSubmit(onSubmit, onInvalid)} className="w-full">
      {draftRestored && (
        <div className="mb-4 p-4 rounded-2xl bg-sage-50 border border-sage-200 text-sm text-sage-800 flex items-start gap-2" role="status">
          <CheckCircle2 className="w-5 h-5 flex-shrink-0 text-sage-600" />
          <span>{t('booking.draftRestored')}</span>
        </div>
      )}
      {/* Anti-spam honeypot: off-screen, skipped by keyboard and screen readers. */}
      <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', top: 'auto', width: 1, height: 1, overflow: 'hidden' }}>
        <label>
          Website
          <input ref={honeypotRef} type="text" name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
        </label>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-8">
        {/* ============================================ */}
        {/* LEFT COLUMN: CALENDAR (boarding) or DATES + VISIT TIMES (home visits) */}
        {/* ============================================ */}
        {isVisits ? (
        <div className="bg-white rounded-3xl shadow-xl p-6 md:p-8">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 bg-orange-100 rounded-xl flex items-center justify-center">
              <HeartHandshake className="w-5 h-5 text-orange-500" />
            </div>
            <div>
              <h3 className="font-bold text-gray-900">{t('visits.title')}</h3>
              <p className="text-sm text-gray-500">{t('visits.subtitle')}</p>
            </div>
          </div>

          {/* Dates: compact, opens a small calendar */}
          <button
            ref={visitDatesRef}
            type="button"
            onClick={() => setShowVisitDates((v) => !v)}
            className="w-full flex items-center justify-between gap-2 px-4 py-3 rounded-2xl border-2 border-orange-200 bg-orange-50 text-left hover:border-orange-300"
          >
            <span className="flex items-center gap-2 text-sm font-medium text-gray-800">
              <Calendar className="w-4 h-4 text-orange-500" />
              {dateRange?.from
                ? dateRange.to && dateRange.to.getTime() !== dateRange.from.getTime()
                  ? `${format(dateRange.from, 'd MMM', { locale: dateLocale })} - ${format(dateRange.to, 'd MMM yyyy', { locale: dateLocale })}`
                  : format(dateRange.from, 'd MMMM yyyy', { locale: dateLocale })
                : t('visits.pickDates')}
            </span>
            <span className="text-xs text-orange-600">{dateRange?.from ? t('visits.changeDates') : ''}</span>
          </button>
          <p className="text-xs text-gray-400 mt-1.5">{t('visits.datesHint')}</p>
          {showVisitDates && (
            <div className="flex justify-center calendar-wrapper mt-3">
              <DayPicker
                mode="range"
                selected={dateRange}
                onSelect={(r) => {
                  // A single tap = one day; a second tap on another day = a period.
                  setDateRange(r?.from && !r.to ? { from: r.from, to: r.from } : r);
                  if (r?.from && r?.to && r.to.getTime() !== r.from.getTime()) setShowVisitDates(false);
                }}
                locale={dateLocale}
                disabled={[{ before: new Date() }, ...closedDates]}
                numberOfMonths={1}
                showOutsideDays
              />
            </div>
          )}
          {showVisitDates && dateRange?.from && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => setShowVisitDates(false)}
                className="mt-2 px-5 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold"
              >
                {t('visits.done')}
              </button>
            </div>
          )}

          <div className="mt-5">
            <p className="text-sm font-medium text-gray-700 mb-1">{t('visits.timeTitle')}</p>
            <VisitClock value={visitSlots} onChange={setVisitSlots} minHours={minVisitHours} minVisitMinutes={minVisitMinutes} locale={locale} />
            {/* Dates can be changed without scrolling back up */}
            <div className="mt-2 flex justify-center">
              <button
                type="button"
                onClick={() => {
                  setShowVisitDates(true);
                  visitDatesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-orange-700 bg-orange-50 hover:bg-orange-100"
              >
                <Calendar className="w-3.5 h-3.5" />
                {dateRange?.from
                  ? `${format(dateRange.from, 'd MMM', { locale: dateLocale })}${dateRange.to && dateRange.to.getTime() !== dateRange.from.getTime() ? ` - ${format(dateRange.to, 'd MMM', { locale: dateLocale })}` : ''} · ${t('visits.changeDates')}`
                  : t('visits.pickDates')}
              </button>
            </div>
          </div>

          {priceCalculation && visitHours > 0 && (
            <div className="mt-4 p-3 bg-orange-50 rounded-2xl text-sm text-gray-700">
              {t('visits.summary', { hours: formatHours(visitHours, locale), days: priceCalculation.days })}
            </div>
          )}

          {/* Finish right here: the review window opens, or the missing fields are named */}
          {status === 'error' && serverError && (
            <div className="mt-4 p-3 bg-red-50 border border-red-100 rounded-xl text-sm text-red-600 flex items-center gap-2" role="alert">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              {serverError}
            </div>
          )}
          <button
            type="submit"
            disabled={status === 'loading' || !dateRange?.from || !dateRange?.to}
            className="mt-4 w-full py-3.5 px-6 bg-gradient-to-r from-primary-500 to-orange-400 hover:from-primary-600 hover:to-orange-500 disabled:from-gray-300 disabled:to-gray-400 text-white font-bold rounded-2xl shadow-lg shadow-orange-200 disabled:shadow-none transition-all flex items-center justify-center gap-2"
          >
            {status === 'loading' ? <Loader2 className="w-5 h-5 animate-spin" /> : <Dog className="w-5 h-5" />}
            {status === 'loading' ? t('booking.sending') : t('booking.bookNow')}
          </button>
          {(!dateRange?.from || !dateRange?.to) && (
            <p className="mt-2 text-xs text-center text-gray-400">{t('errors.selectDates')}</p>
          )}
        </div>
        ) : (
        <div className="bg-white rounded-3xl shadow-xl p-6 md:p-8">
          <div className="flex items-center gap-3 mb-6">
            <div className="w-10 h-10 bg-orange-100 rounded-xl flex items-center justify-center">
              <Calendar className="w-5 h-5 text-orange-500" />
            </div>
            <div>
              <h3 className="font-bold text-gray-900">{t('booking.selectDates')}</h3>
              <p className="text-sm text-gray-500">{t('booking.checkIn')} - {t('booking.checkOut')}</p>
            </div>
          </div>

          {/* Calendar */}
          <div className="flex justify-center calendar-wrapper">
            <DayPicker
              mode="range"
              selected={dateRange}
              onSelect={setDateRange}
              locale={dateLocale}
              // Only past days and days closed by an admin are crossed out.
              // A day full of boarding stays selectable: the request answers
              // "все места заняты" for boarding, while grooming (no place) still goes through.
              disabled={[{ before: new Date() }, ...closedDates]}
              numberOfMonths={1}
              showOutsideDays
              modifiers={{
                weekend: (date) => date.getDay() === 0 || date.getDay() === 6,
              }}
              modifiersClassNames={{
                weekend: 'rdp-day--weekend',
              }}
            />
          </div>

          {/* Selected dates display */}
          {dateRange?.from && (
            <div className="mt-6 p-4 bg-orange-50 rounded-2xl">
              <div className="flex items-center justify-between text-sm">
                <span className="text-gray-600">
                  {dateRange.to
                    ? `${format(dateRange.from, 'd MMM', { locale: dateLocale })} - ${format(dateRange.to, 'd MMM', { locale: dateLocale })}`
                    : format(dateRange.from, 'd MMMM yyyy', { locale: dateLocale })}
                </span>
                {priceCalculation && (
                  <span className="font-bold text-orange-600">
                    {t('booking.days', { count: priceCalculation.days })}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Date error */}
          {errors.startDate && (
            <div className="mt-4 p-3 bg-red-50 border border-red-100 rounded-xl text-sm text-red-600 flex items-center gap-2">
              <AlertCircle className="w-4 h-4" />
              {t('errors.selectDates')}
            </div>
          )}
        </div>
        )}

        {/* ============================================ */}
        {/* RIGHT COLUMN: FORM FIELDS */}
        {/* ============================================ */}
        <div className="bg-white rounded-3xl shadow-xl p-6 md:p-8 space-y-6">
          {/* Service Selection (multi-select / composite order) */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              {t('booking.selectService')}
            </label>
            <p className="text-xs text-gray-400 mb-3">
              {locale === 'en'
                ? 'You can choose several, except boarding together with home sitting'
                : locale === 'ru'
                ? 'Можно выбрать несколько, кроме передержки вместе с присмотром у вас дома'
                : 'შეგიძლიათ აირჩიოთ რამდენიმე'}
            </p>
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
              {visibleServiceKeys.map((key) => {
                const service = pricing.services[key];
                const isSelected = serviceTypes.includes(key);
                const onRequest = pricingMode === 'on_request' || servicesOnRequest.has(key);
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => toggleService(key)}
                    aria-pressed={isSelected}
                    className={`relative p-3 sm:p-4 rounded-2xl border-2 transition-all duration-200 ${
                      isSelected
                        ? 'border-primary-500 bg-orange-50 shadow-md'
                        : 'border-gray-100 bg-gray-50 hover:border-orange-200 hover:bg-orange-50/50'
                    }`}
                  >
                    {/* Checkmark badge for multi-select clarity */}
                    {isSelected && (
                      <CheckCircle2 className="absolute top-2 right-2 w-4 h-4 text-primary-500" />
                    )}
                    <div
                      className={`mx-auto mb-2 ${
                        isSelected ? 'text-primary-500' : 'text-gray-400'
                      }`}
                    >
                      {ServiceIcons[key]}
                    </div>
                    <p
                      className={`text-xs font-medium ${
                        isSelected ? 'text-orange-700' : 'text-gray-600'
                      }`}
                    >
                      {t(`services.${key}.name`)}
                    </p>
                    <p
                      className={`text-xs mt-1 ${
                        isSelected ? 'text-primary-500' : 'text-gray-400'
                      }`}
                    >
                      {onRequest
                        ? (locale === 'en' ? 'by agreement' : locale === 'ru' ? 'договорная' : 'შეთანხმებით')
                        : `${servicesPriceFrom.has(key) ? (locale === 'en' ? 'from ' : locale === 'ru' ? 'от ' : '') : ''}${service.pricePerDay} ₾${servicesPriceFrom.has(key) && locale === 'ka' ? '-დან' : ''}${UNIT_SUFFIX[service.unit ?? 'day'][locale]}`}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* ============================================ */}
          {/* PET SELECTION (for logged-in users with pets) */}
          {/* ============================================ */}
          {isLoggedIn && userPets.length > 0 ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-gray-700">
                  <PawPrint className="w-4 h-4" />
                  <span className="text-sm font-medium">{t('booking.aboutPet')}</span>
                </div>
                <Link
                  href="/dashboard"
                  className="text-xs text-primary-500 hover:text-primary-600 flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" />
                  {t('dashboard.addPet')}
                </Link>
              </div>

              {/* Pet Selector Dropdown */}
              <div className="relative">
                <select
                  value={selectedPetId}
                  onChange={(e) => handlePetSelect(e.target.value)}
                  className="w-full px-4 py-3 pr-10 rounded-xl border border-gray-200 focus:border-primary-500 focus:ring-2 focus:ring-orange-100 outline-none transition-all text-sm appearance-none bg-white cursor-pointer"
                >
                  {userPets.map((pet) => (
                    <option key={pet.id} value={pet.id}>
                      {pet.name} {pet.breed ? `(${pet.breed})` : ''} {pet.age ? `, ${pet.age} ${t('dashboard.years')}` : ''}
                    </option>
                  ))}
                  <option value="new">+ {t('dashboard.addPet')}</option>
                </select>
                <ChevronDown className="w-4 h-4 text-gray-400 absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>

              {/* Show manual pet fields only if "new" is selected */}
              {selectedPetId === 'new' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
                  <div>
                    <input
                      {...register('petName')}
                      type="text"
                      placeholder={`${t('booking.petName')} *`}
                      className={`w-full px-4 py-3 rounded-xl border ${
                        errors.petName ? 'border-red-300 bg-red-50' : 'border-gray-200'
                      } focus:border-primary-500 focus:ring-2 focus:ring-orange-100 outline-none transition-all text-sm`}
                    />
                  </div>
                  <div>
                    <input
                      {...register('petBreed')}
                      type="text"
                      placeholder={t('booking.breed')}
                      className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-primary-500 focus:ring-2 focus:ring-orange-100 outline-none transition-all text-sm"
                    />
                  </div>
                  <div>
                    <input
                      {...register('petAge')}
                      type="number"
                      placeholder={t('booking.age')}
                      min="0"
                      max="25"
                      className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-primary-500 focus:ring-2 focus:ring-orange-100 outline-none transition-all text-sm"
                    />
                  </div>
                </div>
              )}

              {/* Hidden inputs for pet data */}
              <input type="hidden" {...register('petName')} />
              <input type="hidden" {...register('petBreed')} />
              <input type="hidden" {...register('petAge')} />
            </div>
          ) : (
            /* ============================================ */
            /* GUEST MODE: Full Pet Form */
            /* ============================================ */
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-gray-700">
                <PawPrint className="w-4 h-4" />
                <span className="text-sm font-medium">{t('booking.aboutPet')}</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <input
                    {...register('petName')}
                    type="text"
                    placeholder={`${t('booking.petName')} *`}
                    className={`w-full px-4 py-3 rounded-xl border ${
                      errors.petName ? 'border-red-300 bg-red-50' : 'border-gray-200'
                    } focus:border-primary-500 focus:ring-2 focus:ring-orange-100 outline-none transition-all text-sm`}
                  />
                  {errors.petName && (
                    <p className="text-xs text-red-500 mt-1">{t('errors.required')}</p>
                  )}
                </div>
                <div>
                  <input
                    {...register('petBreed')}
                    type="text"
                    placeholder={t('booking.breed')}
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-primary-500 focus:ring-2 focus:ring-orange-100 outline-none transition-all text-sm"
                  />
                </div>
                <div>
                  <input
                    {...register('petAge')}
                    type="number"
                    placeholder={t('booking.age')}
                    min="0"
                    max="25"
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-primary-500 focus:ring-2 focus:ring-orange-100 outline-none transition-all text-sm"
                  />
                </div>
              </div>
            </div>
          )}

          {/* ============================================ */}
          {/* CONTACT DETAILS */}
          {/* ============================================ */}
          {isLoggedIn && userProfile?.full_name && userProfile?.phone ? (
            /* Logged-in user: Show read-only profile info */
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-gray-700">
                  <User className="w-4 h-4" />
                  <span className="text-sm font-medium">{t('booking.yourDetails')}</span>
                </div>
                <Link
                  href="/dashboard"
                  className="text-xs text-primary-500 hover:text-primary-600"
                >
                  {t('dashboard.editProfile')}
                </Link>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="px-4 py-3 rounded-xl bg-gray-50 border border-gray-100">
                  <p className="text-xs text-gray-500 mb-1">{t('booking.yourName')}</p>
                  <p className="text-sm font-medium text-gray-900">{userProfile.full_name}</p>
                </div>
                <div className="px-4 py-3 rounded-xl bg-gray-50 border border-gray-100">
                  <p className="text-xs text-gray-500 mb-1">{t('booking.phone')}</p>
                  <p className="text-sm font-medium text-gray-900">{userProfile.phone}</p>
                </div>
              </div>

              {/* Hidden inputs for form data */}
              <input type="hidden" {...register('fullName')} />
              <input type="hidden" {...register('phone')} />
            </div>
          ) : (
            /* Guest mode: Show editable contact fields */
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-gray-700">
                <User className="w-4 h-4" />
                <span className="text-sm font-medium">{t('booking.yourDetails')}</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <input
                    {...register('fullName')}
                    type="text"
                    placeholder={`${t('booking.yourName')} *`}
                    className={`w-full px-4 py-3 rounded-xl border ${
                      errors.fullName ? 'border-red-300 bg-red-50' : 'border-gray-200'
                    } focus:border-primary-500 focus:ring-2 focus:ring-orange-100 outline-none transition-all text-sm`}
                  />
                  {errors.fullName && (
                    <p className="text-xs text-red-500 mt-1">{t('errors.required')}</p>
                  )}
                </div>
                <div>
                  <input
                    {...register('phone')}
                    type="tel"
                    placeholder={`${t('booking.phone')} *`}
                    className={`w-full px-4 py-3 rounded-xl border ${
                      errors.phone ? 'border-red-300 bg-red-50' : 'border-gray-200'
                    } focus:border-primary-500 focus:ring-2 focus:ring-orange-100 outline-none transition-all text-sm`}
                  />
                  {errors.phone && (
                    <p className="text-xs text-red-500 mt-1">
                      {errors.phone.message === 'errors.invalidPhone'
                        ? t('errors.invalidPhone')
                        : t('errors.required')}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Payment Method */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-3">
              {t('booking.paymentMethod')}
            </label>
            {(() => {
              // Card payment temporarily hidden until online payments are wired up.
              const methods = (Object.keys(PRICING.paymentMethods) as PaymentMethod[]).filter(
                (m) => m !== 'online'
              );
              return (
                <div className={`grid gap-3 ${methods.length < 2 ? 'grid-cols-1' : 'grid-cols-2'}`}>
                  {methods.map((method) => {
                    const isSelected = paymentMethod === method;
                    const Icon = method === 'cash' ? Banknote : CreditCard;
                    return (
                      <button
                        key={method}
                        type="button"
                        onClick={() => handlePaymentChange(method)}
                        className={`flex items-center gap-3 p-4 rounded-2xl border-2 transition-all duration-200 ${
                          isSelected
                            ? 'border-primary-500 bg-orange-50'
                            : 'border-gray-100 bg-gray-50 hover:border-orange-200'
                        }`}
                      >
                        <Icon
                          className={`w-5 h-5 ${isSelected ? 'text-primary-500' : 'text-gray-400'}`}
                        />
                        <span
                          className={`text-sm font-medium ${
                            isSelected ? 'text-orange-700' : 'text-gray-600'
                          }`}
                        >
                          {t(`payment.${method}`)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })()}
          </div>

          {/* Notes */}
          <div>
            <div className="flex items-center gap-2 text-gray-700 mb-3">
              <MessageSquare className="w-4 h-4" />
              <span className="text-sm font-medium">{t('booking.comment')}</span>
            </div>
            <textarea
              {...register('notes')}
              placeholder={t('booking.commentPlaceholder')}
              rows={3}
              className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-primary-500 focus:ring-2 focus:ring-orange-100 outline-none transition-all text-sm resize-none"
            />
          </div>

          {/* Total and Submit */}
          <div className="pt-4 border-t border-gray-100">
            {/* Negotiable price notice (global mode or per-service flag) */}
            {selectedOnRequest ? (
              <div className="mb-4 p-4 bg-gradient-to-r from-orange-50 to-amber-50 rounded-2xl text-center">
                <p className="text-sm font-medium text-orange-700">
                  {locale === 'en'
                    ? 'Price by agreement'
                    : locale === 'ru'
                    ? 'Цена по договорённости'
                    : 'ფასი შეთანხმებით'}
                </p>
                <p className="text-xs text-gray-500 mt-1">
                  {locale === 'en'
                    ? "Leave a request and we'll contact you to confirm the price"
                    : locale === 'ru'
                    ? 'Оставьте заявку, и мы свяжемся для уточнения цены'
                    : 'დატოვეთ განაცხადი და დაგიკავშირდებით ფასის დასაზუსტებლად'}
                </p>
              </div>
            ) : (
              priceCalculation && (
                <div className="mb-4 p-4 bg-gradient-to-r from-orange-50 to-amber-50 rounded-2xl">
                  {priceCalculation.quotes.map((q) => (
                      <div key={q.service} className="flex justify-between items-center mb-2">
                        <span className="text-sm text-gray-600">
                          {t(`services.${q.service}.name`)}{' '}
                          {q.unit === 'once'
                            ? ''
                            : q.unit === 'hour'
                              ? `× ${q.days} ${locale === 'en' ? 'days' : locale === 'ru' ? 'дн.' : 'დღე'} × ${formatHours(q.hoursPerDay ?? 0, locale)} ${locale === 'en' ? 'h' : locale === 'ru' ? 'ч' : 'სთ'}`
                              : `× ${q.days} ${locale === 'en' ? 'days' : locale === 'ru' ? 'дн.' : 'დღე'}`}
                        </span>
                        <span className="text-sm text-gray-600">
                          {formatPrice(q.base)}
                        </span>
                      </div>
                    ))}
                  {priceCalculation.seasons.map((p) => (
                    <p key={p.label} className="text-xs text-gray-500 mb-2">
                      {locale === 'en'
                        ? `Includes "${p.label}": ${p.percent > 0 ? '+' : ''}${p.percent}% for ${p.days} d.`
                        : locale === 'ru'
                        ? `Учтено «${p.label}»: ${p.percent > 0 ? '+' : ''}${p.percent}% за ${p.days} дн.`
                        : `გათვალისწინებულია „${p.label}“: ${p.percent > 0 ? '+' : ''}${p.percent}% ${p.days} დღე`}
                    </p>
                  ))}
                  {priceCalculation.discount > 0 && (
                    <div className="flex justify-between items-center mb-2">
                      <span className="text-sm text-sage-600">{t('booking.discount')}</span>
                      <span className="text-sm text-sage-600">
                        -{formatPrice(priceCalculation.discount)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between items-center pt-2 border-t border-orange-200">
                    <span className="font-bold text-gray-900">{t('booking.total')}</span>
                    <span className="text-2xl font-bold text-primary-500">
                      {formatPrice(priceCalculation.total)}
                    </span>
                  </div>
                </div>
              )
            )}

            {/* Server Error */}
            {status === 'error' && serverError && (
              <div className="mb-4 p-3 bg-red-50 border border-red-100 rounded-xl text-sm text-red-600 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                {serverError}
              </div>
            )}

            {/* Submit Button */}
            <button
              type="submit"
              disabled={status === 'loading' || !dateRange?.from || !dateRange?.to}
              className="w-full py-4 px-6 bg-gradient-to-r from-primary-500 to-orange-400 hover:from-primary-600 hover:to-orange-500 disabled:from-gray-300 disabled:to-gray-400 text-white font-bold rounded-2xl shadow-lg shadow-orange-200 hover:shadow-xl hover:shadow-orange-300 disabled:shadow-none transition-all duration-300 flex items-center justify-center gap-2"
            >
              {status === 'loading' ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  {t('booking.sending')}
                </>
              ) : (
                <>
                  <Dog className="w-5 h-5" />
                  {t('booking.bookNow')}
                </>
              )}
            </button>
            {(!dateRange?.from || !dateRange?.to) && (
              <p className="mt-2 text-xs text-center text-gray-400">{t('errors.selectDates')}</p>
            )}
          </div>
        </div>
      </div>

      {/* Review window for home visits: check dates and hours, then send. */}
      {reviewData && (
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl p-6">
            <h3 className="text-lg font-bold text-gray-900 mb-1">{t('visits.reviewTitle')}</h3>
            <p className="text-sm text-gray-500 mb-4">{t('visits.reviewText')}</p>
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-gray-500">{t('services.daycare.name')}</dt>
                <dd className="font-medium text-gray-900 text-right">{reviewData.petName}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-gray-500">{t('success.dates')}</dt>
                <dd className="font-medium text-gray-900 text-right">
                  {dateRange?.from && format(dateRange.from, 'd MMMM', { locale: dateLocale })}
                  {dateRange?.to && dateRange.from && dateRange.to.getTime() !== dateRange.from.getTime()
                    ? ` - ${format(dateRange.to, 'd MMMM yyyy', { locale: dateLocale })}`
                    : dateRange?.from ? ` ${format(dateRange.from, 'yyyy')}` : ''}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-gray-500">{t('visits.timeTitle')}</dt>
                <dd className="font-medium text-gray-900 text-right">
                  {visitSlots.map((s) => `${s.start}-${s.end}`).join(', ')}
                </dd>
              </div>
              {priceCalculation && (
                <div className="flex justify-between gap-3">
                  <dt className="text-gray-500">{t('visits.reviewHours')}</dt>
                  <dd className="font-medium text-gray-900 text-right">
                    {t('visits.summary', { hours: formatHours(visitHours, locale), days: priceCalculation.days })}
                  </dd>
                </div>
              )}
              <div className="flex justify-between gap-3 pt-2 border-t border-gray-100">
                <dt className="font-bold text-gray-900">{t('booking.total')}</dt>
                <dd className="font-bold text-primary-500 text-right">
                  {selectedOnRequest
                    ? (locale === 'en' ? 'by agreement' : locale === 'ru' ? 'по договорённости' : 'შეთანხმებით')
                    : formatPrice(priceCalculation?.total || 0)}
                </dd>
              </div>
            </dl>
            <div className="flex gap-3 mt-6">
              <button
                type="button"
                onClick={() => setReviewData(null)}
                className="flex-1 py-3 rounded-xl border border-gray-200 text-gray-700 font-semibold hover:bg-gray-50"
              >
                {t('visits.reviewEdit')}
              </button>
              <button
                type="button"
                onClick={() => {
                  const d = reviewData;
                  setReviewData(null);
                  reviewedRef.current = true;
                  void onSubmit(d);
                }}
                className="flex-1 py-3 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 text-white font-bold hover:opacity-95"
              >
                {t('visits.reviewSend')}
              </button>
            </div>
          </div>
        </div>
      )}
      {authPrompt && <AuthPromptModal returnTo={authPrompt} onClose={() => setAuthPrompt(null)} />}
    </form>
  );
}
