// ============================================
// Admin page — registered clients (read-only)
// ============================================

import { redirect } from 'next/navigation';
import { createClient } from '@supabase/supabase-js';
import { setRequestLocale } from 'next-intl/server';
import { Users, ArrowLeft, BookOpen } from 'lucide-react';
import { Link } from '@/i18n/routing';
import { getAdminContext } from '@/lib/admin';
import ClientsTable, { type ClientRow, type ClientBooking } from '@/components/ClientsTable';

interface PageProps {
  params: Promise<{ locale: string }>;
}

export default async function ClientsPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const admin = await getAdminContext();
  if (!admin) {
    redirect(`/${locale}`);
  }

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );

  // Cap the list to the most recent N clients so the page can't grow unbounded
  // as the client base scales. Pets/bookings are then loaded only for these
  // clients (bounded) rather than fetching the whole tables.
  const CLIENTS_LIMIT = 500;

  const [{ data: profiles }, usersRes] = await Promise.all([
    db
      .from('profiles')
      .select('id, auth_user_id, full_name, phone, telegram_username, role, created_at')
      .order('created_at', { ascending: false })
      .limit(CLIENTS_LIMIT),
    db.auth.admin.listUsers({ page: 1, perPage: 1000 }),
  ]);

  const ownerIds = (profiles ?? []).map((p) => p.id);
  const [{ data: pets }, { data: bookings }] = await Promise.all([
    db.from('pets').select('owner_id, name, breed').in('owner_id', ownerIds),
    db
      .from('bookings')
      .select('id, user_id, start_date, end_date, service_type, status, total_price')
      .in('user_id', ownerIds),
  ]);

  const capped = (profiles?.length ?? 0) >= CLIENTS_LIMIT;

  const emailById = new Map<string, string>();
  const confirmedById = new Map<string, boolean>();
  for (const u of usersRes.data?.users ?? []) {
    emailById.set(u.id, u.email ?? '');
    confirmedById.set(u.id, !!u.email_confirmed_at);
  }

  const petsByOwner = new Map<string, { name: string; breed: string | null }[]>();
  for (const p of pets ?? []) {
    const arr = petsByOwner.get(p.owner_id) ?? [];
    arr.push({ name: p.name, breed: p.breed ?? null });
    petsByOwner.set(p.owner_id, arr);
  }

  const bookingsByUser = new Map<string, ClientBooking[]>();
  for (const b of bookings ?? []) {
    const arr = bookingsByUser.get(b.user_id) ?? [];
    arr.push({
      id: b.id,
      startDate: b.start_date,
      endDate: b.end_date,
      service: b.service_type,
      status: b.status,
      total: Number(b.total_price) || 0,
    });
    bookingsByUser.set(b.user_id, arr);
  }
  // Most recent bookings first.
  for (const arr of bookingsByUser.values()) {
    arr.sort((a, b) => (a.startDate < b.startDate ? 1 : -1));
  }

  const clients: ClientRow[] = (profiles ?? []).map((p) => ({
    id: p.id,
    fullName: p.full_name ?? null,
    phone: p.phone ?? null,
    telegram: p.telegram_username ?? null,
    email: emailById.get(p.auth_user_id) ?? '',
    hasAccount: !!p.auth_user_id,
    emailConfirmed: p.auth_user_id ? confirmedById.get(p.auth_user_id) ?? false : false,
    createdAt: p.created_at ?? null,
    isAdmin: p.role === 'admin',
    pets: petsByOwner.get(p.id) ?? [],
    bookings: bookingsByUser.get(p.id) ?? [],
  }));

  return (
    <div className="min-h-screen bg-pattern">
      {/* Header — matches the main site */}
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

      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="mb-6">
          <div className="inline-flex items-center gap-2 px-4 py-2 bg-white rounded-full shadow-md mb-4">
            <Users className="w-4 h-4 text-orange-500" />
            <span className="text-sm font-medium text-gray-700">База клиентов</span>
          </div>
          <h1 className="text-2xl md:text-3xl font-bold text-gray-900">Клиенты</h1>
          <p className="text-sm text-gray-500 mt-1">Зарегистрированные пользователи сайта</p>
        </div>

        <ClientsTable clients={clients} capped={capped} limit={CLIENTS_LIMIT} selfProfileId={admin.profileId} />
      </div>
    </div>
  );
}
