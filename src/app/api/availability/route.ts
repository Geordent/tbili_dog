// ============================================
// API: Get Unavailable Dates
// Returns dates that are fully booked (3+ dogs)
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getAdminContext } from '@/lib/admin';
import { validateAvailabilityWindow } from '@/lib/booking-dates';
import { alertAdmin } from '@/lib/alert';

function getAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const fromDate = searchParams.get('from');
    const toDate = searchParams.get('to');
    const debug = searchParams.get('debug') === 'true';

    if (!fromDate || !toDate) {
      return NextResponse.json(
        { error: 'Missing from or to date parameters' },
        { status: 400 }
      );
    }

    // Bound the window: get_unavailable_dates() builds one row per day, so an
    // unbounded range (e.g. 2000..9999) is a cheap way to load the database.
    const windowError = validateAvailabilityWindow(fromDate, toDate);
    if (windowError) {
      return NextResponse.json({ error: windowError }, { status: 400 });
    }

    const supabase = getAdminClient();

    // Stale pending bookings are released by the scheduled cron job
    // (/api/cron/expire-pending), not from this public, unauthenticated GET —
    // so a drive-by request can no longer trigger writes on the bookings table.

    // If debug mode, also get booking counts.
    // Exposes client names + pet details, so it is admin-only.
    if (debug) {
      const admin = await getAdminContext();
      if (!admin) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }

      const { data: bookings, error: bookingsError } = await supabase
        .from('bookings')
        .select(`
          id,
          start_date,
          end_date,
          status,
          service_type,
          pet:pets(name),
          profile:profiles!bookings_user_id_fkey(full_name)
        `)
        .in('status', ['pending', 'confirmed'])
        .gte('end_date', fromDate)
        .lte('start_date', toDate);

      if (bookingsError) {
        console.error('Debug bookings fetch error:', bookingsError);
      }

      return NextResponse.json({
        debug: true,
        fromDate,
        toDate,
        activeBookings: bookings || [],
        bookingCount: bookings?.length || 0,
        message: 'Max 3 dogs allowed per date. Use /api/availability?from=...&to=... without debug for production.',
      });
    }

    // Call the database function to get unavailable dates
    const { data, error } = await supabase.rpc('get_unavailable_dates', {
      p_from_date: fromDate,
      p_to_date: toDate,
    });

    if (error) {
      // Degraded mode: we couldn't compute unavailable dates. Return an empty
      // set so the calendar still renders. This cannot cause an overbooking —
      // the booking INSERT trigger (migration 005) is the authoritative capacity
      // guard; at worst a full day briefly shows as available until the DB
      // recovers. Log loudly so the fault is visible rather than silently masked.
      await alertAdmin(
        'availability/degraded',
        error,
        { note: 'календарь показывает все даты свободными, вместимость держит триггер БД' }
      );
      return NextResponse.json({ unavailableDates: [] });
    }

    // Extract just the dates
    const unavailableDates = (data || []).map(
      (row: { unavailable_date: string }) => row.unavailable_date
    );

    // Days closed by an admin, separately: home visits ignore boarding
    // capacity (migration 026) but cannot be booked on closed days.
    const closedDates: string[] = [];
    const { data: blocked } = await supabase
      .from('blocked_dates')
      .select('start_date, end_date')
      .lte('start_date', toDate)
      .gte('end_date', fromDate);
    for (const r of blocked ?? []) {
      const start = Date.parse(`${r.start_date > fromDate ? r.start_date : fromDate}T00:00:00Z`);
      const end = Date.parse(`${r.end_date < toDate ? r.end_date : toDate}T00:00:00Z`);
      for (let t = start; t <= end; t += 86_400_000) closedDates.push(new Date(t).toISOString().slice(0, 10));
    }

    return NextResponse.json({ unavailableDates, closedDates });
  } catch (error) {
    console.error('Availability API error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
