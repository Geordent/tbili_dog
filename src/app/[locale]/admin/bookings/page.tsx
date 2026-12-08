// ============================================
// Admin page — bookings calendar (manage & create bookings)
// ============================================

import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { CalendarDays, ArrowLeft, BookOpen } from 'lucide-react';
import { Link } from '@/i18n/routing';
import { getAdminContext } from '@/lib/admin';
import BookingsCalendar from '@/components/BookingsCalendar';

interface PageProps {
  params: Promise<{ locale: string }>;
}

export default async function AdminBookingsPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const admin = await getAdminContext();
  if (!admin) {
    redirect(`/${locale}`);
  }

  return (
    <div className="min-h-screen bg-pattern">
      <header className="glass border-b border-orange-100 sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <Link href="/" className="flex items-center gap-2 group">
              <div className="w-10 h-10 bg-gradient-to-br from-orange-400 to-amber-500 rounded-xl flex items-center justify-center shadow-lg shadow-orange-200 group-hover:shadow-orange-300 transition-shadow">
                <span className="text-white text-xl">🐕</span>
              </div>
              <span className="font-bold text-gray-900 text-lg">TbiliDog</span>
            </Link>
            <div className="flex items-center gap-1">
              <Link
                href="/admin/help"
                className="flex items-center gap-2 px-3 py-2 text-sm font-medium text-orange-600 hover:text-orange-700 transition-colors"
              >
                <BookOpen className="w-4 h-4" />
                <span>Инструкция</span>
              </Link>
              <Link
                href="/admin"
                className="flex items-center gap-2 px-3 py-2 text-sm font-medium text-gray-700 hover:text-orange-600 transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Настройки</span>
              </Link>
            </div>
          </div>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="mb-6">
          <div className="inline-flex items-center gap-2 px-4 py-2 bg-white rounded-full shadow-md mb-4">
            <CalendarDays className="w-4 h-4 text-orange-500" />
            <span className="text-sm font-medium text-gray-700">Брони и календарь</span>
          </div>
          <h1 className="text-2xl md:text-3xl font-bold text-gray-900">Календарь броней</h1>
          <p className="text-sm text-gray-500 mt-1">
            Занятые дни, ручной ввод и редактирование броней
          </p>
        </div>

        <BookingsCalendar />
      </div>
    </div>
  );
}
