// ============================================
// API: Single Pet Management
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

interface RouteParams {
  params: Promise<{ id: string }>;
}

// UPDATE pet
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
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

    // Verify pet belongs to user
    const { data: existingPet } = await supabase
      .from('pets')
      .select('id')
      .eq('id', id)
      .eq('owner_id', profile.id)
      .single();

    if (!existingPet) {
      return NextResponse.json({ error: 'Pet not found' }, { status: 404 });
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
      .update({
        name,
        breed: breed || null,
        age: age ?? null,
        notes: notes || null,
      })
      .eq('id', id)
      .select()
      .single();

    if (error) {
      console.error('Pet update error:', error);
      return NextResponse.json({ error: 'Failed to update pet' }, { status: 500 });
    }

    return NextResponse.json({ pet });
  } catch (error) {
    console.error('Pet PUT error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// DELETE pet
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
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

    // Verify pet belongs to user and delete
    const { error } = await supabase
      .from('pets')
      .delete()
      .eq('id', id)
      .eq('owner_id', profile.id);

    if (error) {
      console.error('Pet delete error:', error);
      return NextResponse.json({ error: 'Failed to delete pet' }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Pet DELETE error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
