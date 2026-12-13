import { createServerClient } from "@supabase/ssr";
import { DEMO_MODE } from "@/lib/demo/flag";
import { createDemoSupabaseClient } from "@/lib/demo/fakeSupabase";

// Cookieless anon Supabase client for PUBLIC reads from server contexts that
// must stay statically optimizable — `sitemap.ts` and `generateMetadata`.
//
// The cookie-based `./server` client calls `next/headers` `cookies()`, which
// forces dynamic rendering (DYNAMIC_SERVER_USAGE) and, in a route that catches
// its own errors (the sitemap), silently drops data instead of failing loudly.
// Public tables (`categories`, the anon-granted columns of `users`) need only
// the anon key + RLS — no session — so we pass a no-op cookie store and never
// touch request state.
function createRealAnonClient() {
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => [], setAll: () => {} } },
  );
}

export function createAnonClient(): ReturnType<typeof createRealAnonClient> {
  // Demo build: in-memory fictional dataset, read-only, no backend.
  if (DEMO_MODE) {
    return createDemoSupabaseClient() as unknown as ReturnType<typeof createRealAnonClient>;
  }
  return createRealAnonClient();
}
