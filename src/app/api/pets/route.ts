// ============================================
// API: Pet Management
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';

// Untyped client for flexible operations
async function getAuthenticatedUser() {
  const { createSupabaseServer } = await import('@/lib/supabase/server');
  const supabase = await createSupabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  return user;
}

function getAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

const petSchema = z.object({
  name: z.string().min(1).max(50),
  breed: z.string().max(100).optional().or(z.literal('')),
  age: z.number().min(0).max(30).optional().nullable(),
  notes: z.string().max(500).optional().or(z.literal('')),
});

// GET all pets for current user
export async function GET() {
  try {
    const user = await getAuthenticatedUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const supabase = getAdminClient();

    // Get profile ID
    const { data: profile } = await supabase
      .from('profiles')
      .select('id')
      .eq('auth_user_id', user.id)
      .single();

    if (!profile) {
      return NextResponse.json({ pets: [] });
    }

    const { data: pets, error } = await supabase
      .from('pets')
      .select('*')
      .eq('owner_id', profile.id)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Pets fetch error:', error);
      return NextResponse.json({ error: 'Failed to fetch pets' }, { status: 500 });
    }

    return NextResponse.json({ pets: pets || [] });
  } catch (error) {
    console.error('Pets GET error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// CREATE new pet
export async function POST(request: NextRequest) {
  try {
    const user = await getAuthenticatedUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const supabase = getAdminClient();

    // Get profile ID
    const { data: profile } = await supabase
      .from('profiles')
      .select('id')
      .eq('auth_user_id', user.id)
      .single();

    if (!profile) {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
    }

    const body = await request.json();
    const validationResult = petSchema.safeParse(body);

    if (!validationResult.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validationResult.error.flatten() },
        { status: 400 }
      );
    }

    const { name, breed, age, notes } = validationResult.data;

    const { data: pet, error } = await supabase
      .from('pets')
      .insert({
        owner_id: profile.id,
        name,
        breed: breed || null,
        age: age ?? null,
        notes: notes || null,
      })
      .select()
      .single();

    if (error) {
      console.error('Pet creation error:', error);
      return NextResponse.json({ error: 'Failed to create pet' }, { status: 500 });
    }

    return NextResponse.json({ pet }, { status: 201 });
  } catch (error) {
    console.error('Pets POST error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
