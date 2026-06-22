// ============================================
// API: Upload Pet Photo
// ============================================

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createSupabaseServer } from '@/lib/supabase/server';

function getAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: petId } = await params;
    const supabase = await createSupabaseServer();

    // Check authentication
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Get form data with file
    const formData = await request.formData();
    const file = formData.get('photo') as File | null;

    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }

    // Validate file type
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      return NextResponse.json(
        { error: 'Invalid file type. Allowed: JPEG, PNG, WebP' },
        { status: 400 }
      );
    }

    // Validate file size (max 5MB)
    const maxSize = 5 * 1024 * 1024;
    if (file.size > maxSize) {
      return NextResponse.json(
        { error: 'File too large. Max 5MB' },
        { status: 400 }
      );
    }

    const adminClient = getAdminClient();

    // Verify pet belongs to user
    const { data: profile } = await adminClient
      .from('profiles')
      .select('id')
      .eq('auth_user_id', user.id)
      .single();

    if (!profile) {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
    }

    const { data: pet } = await adminClient
      .from('pets')
      .select('id, photo_url')
      .eq('id', petId)
      .eq('owner_id', profile.id)
      .single();

    if (!pet) {
      return NextResponse.json({ error: 'Pet not found' }, { status: 404 });
    }

    // Delete old photo if exists
    if (pet.photo_url) {
      const oldPath = pet.photo_url.split('/pet-photos/')[1];
      if (oldPath) {
        await adminClient.storage.from('pet-photos').remove([oldPath]);
      }
    }

    // Generate unique filename
    const ext = file.name.split('.').pop() || 'jpg';
    const fileName = `${user.id}/${petId}-${Date.now()}.${ext}`;

    // Convert file to buffer
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Upload to Supabase Storage
    const { error: uploadError } = await adminClient.storage
      .from('pet-photos')
      .upload(fileName, buffer, {
        contentType: file.type,
        upsert: true,
      });

    if (uploadError) {
      console.error('Upload error:', uploadError);
      return NextResponse.json(
        { error: 'Failed to upload photo' },
        { status: 500 }
      );
    }

    // Get public URL
    const { data: urlData } = adminClient.storage
      .from('pet-photos')
      .getPublicUrl(fileName);

    const photoUrl = urlData.publicUrl;

    // Update pet with photo URL
    const { data: updatedPet, error: updateError } = await adminClient
      .from('pets')
      .update({ photo_url: photoUrl })
      .eq('id', petId)
      .eq('owner_id', profile.id) // self-defending: only the owner's pet
      .select()
      .single();

    if (updateError) {
      console.error('Update error:', updateError);
      return NextResponse.json(
        { error: 'Failed to update pet' },
        { status: 500 }
      );
    }

    return NextResponse.json({ pet: updatedPet, photoUrl });
  } catch (error) {
    console.error('Pet photo upload error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// DELETE - Remove pet photo
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: petId } = await params;
    const supabase = await createSupabaseServer();

    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const adminClient = getAdminClient();

    // Get profile
    const { data: profile } = await adminClient
      .from('profiles')
      .select('id')
      .eq('auth_user_id', user.id)
      .single();

    if (!profile) {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
    }

    // Get pet
    const { data: pet } = await adminClient
      .from('pets')
      .select('id, photo_url')
      .eq('id', petId)
      .eq('owner_id', profile.id)
      .single();

    if (!pet) {
      return NextResponse.json({ error: 'Pet not found' }, { status: 404 });
    }

    // Delete photo from storage
    if (pet.photo_url) {
      const path = pet.photo_url.split('/pet-photos/')[1];
      if (path) {
        await adminClient.storage.from('pet-photos').remove([path]);
      }
    }

    // Update pet to remove photo URL
    await adminClient
      .from('pets')
      .update({ photo_url: null })
      .eq('id', petId)
      .eq('owner_id', profile.id); // self-defending: only the owner's pet

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Pet photo delete error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
