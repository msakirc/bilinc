import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { DEMO_MODE } from "@/lib/demo/flag";
import { createDemoSupabaseClient } from "@/lib/demo/fakeSupabase";

async function createRealClient() {
  const cookieStore = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Server Component — ignore
          }
        },
      },
    }
  );
}

export async function createClient(): ReturnType<typeof createRealClient> {
  // Demo build: in-memory fictional dataset, read-only, no backend.
  if (DEMO_MODE) {
    return createDemoSupabaseClient() as unknown as Awaited<ReturnType<typeof createRealClient>>;
  }
  return createRealClient();
}
