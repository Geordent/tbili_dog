// ============================================
// Admin page: requests the site refused (migration 028)
// How many clients were turned away because boarding was full, the sitter
// was already taken or the day was closed, by month, and which days were
// asked for most. Read only; the rows are written by /api/bookings and
// /api/leads (src/lib/refusals.ts).
// ============================================

import { redirect } from 'next/navigation';
import { createClient } from '@supabase/supabase-js';
import { setRequestLocale } from 'next-intl/server';
import { ArrowLeft } from 'lucide-react';
import { Link } from '@/i18n/routing';
import AdminNav from '@/components/AdminNav';
import { getAdminContext } from '@/lib/admin';
import RefusalStats from '@/components/RefusalStats';
import { refusalsSince, type RefusalRow } from '@/lib/refusals';

interface PageProps {
  params: Promise<{ locale: string }>;
}

export default async function AdminStatsPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const admin = await getAdminContext();
  if (!admin) {
    redirect(`/${locale}`);
  }

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await db
    .from('booking_refusals')
    .select('created_at, reason, service, start_date, end_date, client_key')
    .gte('created_at', refusalsSince())
    .order('created_at', { ascending: false })
    .limit(5000);
  const rows = (data ?? []) as RefusalRow[];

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
            <Link
              href="/dashboard"
              className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-gray-700 hover:text-orange-600 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>В кабинет</span>
            </Link>
          </div>
        </div>
      </header>

      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="mb-6">
          <AdminNav />
          <h1 className="text-2xl md:text-3xl font-bold text-gray-900">Отказы сайта</h1>
          <p className="text-sm text-gray-500 mt-1">
            Сколько заявок сайт не принял, потому что не было мест, присмотр был уже занят или день закрыт. За последний
            год. Повторные попытки одного человека на те же даты в течение часа считаются одним отказом.
          </p>
        </div>

        <RefusalStats rows={rows} failed={!!error} />
      </div>
    </div>
  );
}
