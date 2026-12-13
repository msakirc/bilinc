// web/scripts/sentinel/probes/supabase.mjs
import { createClient } from '@supabase/supabase-js';

export function makeSupabase({ url, anonKey }) {
  return createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

// p3 availability: an anon SELECT that MUST return rows; a Postgrest error = RLS/availability failure.
// Default is `cities` DELIBERATELY: it's read anon in prod today (proven-green), static, always
// non-empty, and has NO function-calling SELECT policy. Do NOT point this at `listings`/`reviews`
// etc — those carry `is_admin`/`user_owns_listing` policies anon can't EXECUTE (the anon-401
// OR-short-circuit class this project has hit repeatedly) and may be empty pre-launch → false page.
// This probe's job is the anon-availability signal (PostgREST/auth/not-paused), not per-table RLS.
export async function probeAnonRead(sb, { table = 'cities', column = 'code' } = {}) {
  const { data, error } = await sb.from(table).select(column).limit(1);
  if (error) return { ok: false, evidence: `anon ${table}: ${error.code || ''} ${error.message}` };
  return (data && data.length > 0) ? { ok: true, evidence: `anon ${table} ok` } : { ok: false, evidence: `anon ${table} returned 0 rows` };
}

// login smoke: mint a token only, NO writes. Sign out to avoid session reuse.
export async function probeLoginSmoke(sb, { email, password }) {
  if (!email || !password) return { ok: true, evidence: 'login smoke disabled (no creds)' };
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (sb.auth.signOut) { try { await sb.auth.signOut(); } catch {} }
  if (error || !data.session) return { ok: false, evidence: `login smoke: ${error?.message || 'no session'}` };
  return { ok: true, evidence: 'login smoke minted a session' };
}
