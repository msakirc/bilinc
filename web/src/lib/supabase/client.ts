import { createBrowserClient } from "@supabase/ssr";
import { DEMO_MODE } from "@/lib/demo/flag";
import { createDemoSupabaseClient } from "@/lib/demo/fakeSupabase";

function createRealClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );
}

export function createClient(): ReturnType<typeof createRealClient> {
  // Demo build: in-memory fictional dataset, read-only, no backend.
  if (DEMO_MODE) {
    return createDemoSupabaseClient() as unknown as ReturnType<typeof createRealClient>;
  }
  return createRealClient();
}
