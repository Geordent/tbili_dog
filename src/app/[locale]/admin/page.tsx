// ============================================
// Admin page — business settings (role-gated)
// ============================================

import { redirect } from 'next/navigation';
import { createClient } from '@supabase/supabase-js';
import { setRequestLocale } from 'next-intl/server';
import { getAdminContext, listAdmins } from '@/lib/admin';
import AdminSettings from '@/components/AdminSettings';

interface PageProps {
  params: Promise<{ locale: string }>;
}

export default async function AdminPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const admin = await getAdminContext();
  if (!admin) {
    // Hide the page from non-admins
    redirect(`/${locale}`);
  }

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );

  const [{ data: services }, { data: settings }, admins] = await Promise.all([
    db.from('services').select('id, price_per_day, min_days, active, sort_order, price_on_request').order('sort_order'),
    db.from('app_settings').select('*').eq('id', 1).maybeSingle(),
    listAdmins(),
  ]);

  return (
    <AdminSettings
      initialServices={services ?? []}
      initialSettings={settings}
      adminName={admin.fullName}
      initialAdmins={admins}
      selfProfileId={admin.profileId}
    />
  );
}
