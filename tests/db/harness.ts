// ============================================
// DB test harness: real Postgres (PGlite, WASM) + a minimal Supabase stub.
// Applies every file in supabase/migrations in order, so migrations are tested
// exactly as `supabase db push` would apply them — no Docker required.
// ============================================

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';

const MIGRATIONS_DIR = join(__dirname, '..', '..', 'supabase', 'migrations');

// Just enough of Supabase for our migrations: API roles with cloud-like
// default privileges (anon/authenticated get ALL on new public objects — RLS
// and explicit REVOKEs are what actually protect data), auth.uid()/auth.role()
// driven by request.jwt.claim.* settings, and the storage tables migration 012 touches.
const SUPABASE_STUB = `
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE TABLE auth.users (id UUID PRIMARY KEY, email TEXT);
CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE FUNCTION auth.role() RETURNS TEXT LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('request.jwt.claim.role', true), '') $$;

CREATE SCHEMA storage;
CREATE TABLE storage.buckets (id TEXT PRIMARY KEY, name TEXT, public BOOLEAN);
CREATE TABLE storage.objects (id UUID DEFAULT gen_random_uuid(), bucket_id TEXT, name TEXT);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION storage.foldername(name TEXT) RETURNS TEXT[] LANGUAGE sql AS
  $$ SELECT string_to_array(name, '/') $$;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
`;

export function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
}

/** Fresh database with the stub and migrations applied (optionally only up to `until`, exclusive). */
export async function createTestDb(opts: { until?: string } = {}): Promise<PGlite> {
  const db = await PGlite.create({ extensions: { uuid_ossp } });
  await db.exec(SUPABASE_STUB);
  for (const file of migrationFiles()) {
    if (opts.until && file >= opts.until) break;
    try {
      await db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    } catch (e) {
      throw new Error(`Migration ${file} failed: ${(e as Error).message}`);
    }
  }
  return db;
}

type ApiRole = 'anon' | 'authenticated' | 'service_role';

/** Run `fn` as a Supabase API role (as PostgREST would), then restore the superuser. */
export async function asRole<T>(
  db: PGlite,
  role: ApiRole,
  fn: () => Promise<T>,
  sub?: string
): Promise<T> {
  await db.exec(`SELECT set_config('request.jwt.claim.role', '${role}', false)`);
  await db.exec(`SELECT set_config('request.jwt.claim.sub', '${sub ?? ''}', false)`);
  await db.exec(`SET ROLE ${role}`);
  try {
    return await fn();
  } finally {
    await db.exec('RESET ROLE');
    await db.exec(`SELECT set_config('request.jwt.claim.role', '', false)`);
    await db.exec(`SELECT set_config('request.jwt.claim.sub', '', false)`);
  }
}

/** Insert a guest client + one dog. Returns their ids. */
export async function seedClient(db: PGlite, phone: string, petName = 'Rex') {
  const p = await db.query<{ id: string }>(
    `INSERT INTO profiles (full_name, phone) VALUES ('Client ' || $1, $1) RETURNING id`,
    [phone]
  );
  const pet = await db.query<{ id: string }>(
    `INSERT INTO pets (owner_id, name) VALUES ($1, $2) RETURNING id`,
    [p.rows[0].id, petName]
  );
  return { profileId: p.rows[0].id, petId: pet.rows[0].id };
}

export async function book(
  db: PGlite,
  c: { profileId: string; petId: string },
  start: string,
  end: string,
  status = 'pending'
): Promise<string> {
  const r = await db.query<{ id: string }>(
    `INSERT INTO bookings (user_id, pet_id, start_date, end_date, service_type, payment_method, total_price, status)
     VALUES ($1, $2, $3, $4, 'hotel', 'cash', 0, $5) RETURNING id`,
    [c.profileId, c.petId, start, end, status]
  );
  return r.rows[0].id;
}
