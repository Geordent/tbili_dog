// ============================================
// API: Admin bookings — list (by date range) + manual create
// Admin-only. Powers the /admin/bookings calendar.
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { visitBusyReason } from '@/lib/booking-db-error';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { getAdminContext } from '@/lib/admin';
import { reportWaitingOnFullDays } from '@/lib/full-days';
import { validateStayDates, STAY_DATE_MESSAGES, isValidIsoDate, inclusiveDays, MAX_AVAILABILITY_RANGE_DAYS } from '@/lib/booking-dates';

function adminDb() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// GET ?from=YYYY-MM-DD&to=YYYY-MM-DD — bookings overlapping the range + capacity
export async function GET(request: NextRequest) {
  const admin = await getAdminContext();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { searchParams } = new URL(request.url);
  const from = searchParams.get('from') || '';
  const to = searchParams.get('to') || '';
  if (!DATE.test(from) || !DATE.test(to) || !isValidIsoDate(from) || !isValidIsoDate(to)) {
    return NextResponse.json({ error: 'from/to required (YYYY-MM-DD)' }, { status: 400 });
  }
  if (to < from || inclusiveDays(from, to) > MAX_AVAILABILITY_RANGE_DAYS) {
    return NextResponse.json({ error: 'Слишком широкий период' }, { status: 400 });
  }

  const db = adminDb();
  const [{ data: bookings }, { data: settings }, { data: blocked }] = await Promise.all([
    db
      .from('bookings')
      // overlap: starts on/before range end AND ends on/after range start
      .select(
        'id, pet_id, start_date, end_date, service_type, service_types, status, total_price, notes, visit_slots, hours_per_day, ' +
          'profiles:user_id (full_name, phone, telegram_username), pets:pet_id (name, breed)'
      )
      .lte('start_date', to)
      .gte('end_date', from)
      .neq('status', 'cancelled')
      .neq('status', 'rejected')
      .order('start_date', { ascending: true }),
    db.from('app_settings').select('max_capacity').eq('id', 1).maybeSingle(),
    // Closed days (admin) overlapping the same range.
    db
      .from('blocked_dates')
      .select('id, start_date, end_date, reason')
      .lte('start_date', to)
      .gte('end_date', from)
      .order('start_date', { ascending: true }),
  ]);

  return NextResponse.json({
    bookings: bookings ?? [],
    maxCapacity: (settings?.max_capacity as number) ?? 3,
    blocked: blocked ?? [],
  });
}

const createSchema = z.object({
  fullName: z.string().trim().min(1).max(100),
  phone: z.string().trim().min(3).max(50),
  petName: z.string().trim().max(100).optional().or(z.literal('')),
  petBreed: z.string().trim().max(100).optional().or(z.literal('')),
  petAge: z.union([z.number(), z.string()]).optional(),
  serviceType: z.enum(['hotel', 'daycare', 'grooming']),
  startDate: z.string().regex(DATE),
  endDate: z.string().regex(DATE),
  totalPrice: z.union([z.number(), z.string()]).optional(),
  notes: z.string().trim().max(2000).optional().or(z.literal('')),
});

// POST — create a manual booking (guest profile by phone + pet + confirmed booking)
export async function POST(request: NextRequest) {
  const admin = await getAdminContext();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const parsed = createSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: 'Проверьте поля', details: parsed.error.flatten() }, { status: 400 });
  }
  const d = parsed.data;
  const dateError = validateStayDates(d.startDate, d.endDate);
  if (dateError) {
    return NextResponse.json(
      {
        error:
          dateError === 'past'
            ? 'Нельзя создать бронь на прошедшую дату'
            : STAY_DATE_MESSAGES[dateError],
      },
      { status: 400 }
    );
  }

  const db = adminDb();

  // Guest profile, matched by phone (unique). auth_user_id stays null.
  let profileId: string;
  const { data: existingProfile } = await db
    .from('profiles')
    .select('id')
    .eq('phone', d.phone)
    .maybeSingle();
  if (existingProfile) {
    profileId = existingProfile.id;
  } else {
    const { data: np, error } = await db
      .from('profiles')
      .insert({ full_name: d.fullName, phone: d.phone })
      .select('id')
      .single();
    if (error || !np) {
      console.error('[ADMIN BOOKINGS] profile error:', error);
      return NextResponse.json({ error: 'Не удалось создать клиента' }, { status: 500 });
    }
    profileId = np.id;
  }

  // Pet (find by name under this profile, else create).
  const petName = d.petName || 'Питомец';
  let petId: string;
  const { data: existingPet } = await db
    .from('pets')
    .select('id')
    .eq('owner_id', profileId)
    .eq('name', petName)
    .maybeSingle();
  if (existingPet) {
    petId = existingPet.id;
  } else {
    const age = d.petAge !== undefined && d.petAge !== '' ? parseInt(String(d.petAge), 10) : null;
    const { data: np, error } = await db
      .from('pets')
      .insert({
        owner_id: profileId,
        name: petName,
        breed: d.petBreed || null,
        age: Number.isFinite(age as number) ? age : null,
      })
      .select('id')
      .single();
    if (error || !np) {
      console.error('[ADMIN BOOKINGS] pet error:', error);
      return NextResponse.json({ error: 'Не удалось создать питомца' }, { status: 500 });
    }
    petId = np.id;
  }

  const price = d.totalPrice !== undefined && d.totalPrice !== '' ? Number(d.totalPrice) : 0;
  const { data: booking, error } = await db
    .from('bookings')
    .insert({
      user_id: profileId,
      pet_id: petId,
      start_date: d.startDate,
      end_date: d.endDate,
      service_type: d.serviceType,
      service_types: [d.serviceType],
      payment_method: 'cash',
      total_price: Number.isFinite(price) ? price : 0,
      status: 'confirmed',
      notes: d.notes || null,
    })
    .select('id')
    .single();

  if (error || !booking) {
    const msg = (error?.message || '').toLowerCase();
    const busy = visitBusyReason(error?.message, true);
    const closed = msg.includes('закрыт');
    const noSpots = closed || msg.includes('not available') || msg.includes('заняты');
    console.error('[ADMIN BOOKINGS] booking error:', error);
    return NextResponse.json(
      {
        error: busy
          ? busy
          : closed
          ? 'На эти даты приём закрыт. Сначала откройте даты в календаре.'
          : noSpots
            ? 'На эти даты нет свободных мест'
            : 'Не удалось создать бронь',
      },
      { status: noSpots ? 409 : 500 }
    );
  }

  // A manual confirmed booking can fill a day that requests are waiting on.
  const waitingOnFullDays = await reportWaitingOnFullDays(db, booking.id);

  return NextResponse.json({ success: true, id: booking.id, waitingOnFullDays });
}
