// ============================================
// API: Get Unavailable Dates
// Returns dates that are fully booked (3+ dogs)
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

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

    const supabase = getAdminClient();

    // If debug mode, also get booking counts
    if (debug) {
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
    // Using type assertion as the function may not exist yet in DB
    const { data, error } = await (supabase.rpc as Function)('get_unavailable_dates', {
      p_from_date: fromDate,
      p_to_date: toDate,
    });

    if (error) {
      console.error('Availability check error:', error);
      // Return empty array if function doesn't exist yet
      return NextResponse.json({ unavailableDates: [] });
    }

    // Extract just the dates
    const unavailableDates = (data || []).map(
      (row: { unavailable_date: string }) => row.unavailable_date
    );

    return NextResponse.json({ unavailableDates });
  } catch (error) {
    console.error('Availability API error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
