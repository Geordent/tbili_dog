// ============================================
// Client-side Supabase Client
// For use in Client Components
// ============================================

import { createBrowserClient } from '@supabase/ssr';
import type { Database } from './types';

export function createSupabaseBrowser() {
  return createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );
}
