import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { DEMO_MODE } from "@/lib/demo/flag";

export async function updateSession(request: NextRequest) {
  // Demo build: no accounts exist, so the owner panel and admin area are
  // unreachable — send them home instead of to a sign-in that always refuses.
  if (DEMO_MODE) {
    const p = request.nextUrl.pathname;
    if (p.startsWith("/panel") || p.startsWith("/yonetim")) {
      const url = request.nextUrl.clone();
      url.pathname = "/";
      return NextResponse.redirect(url);
    }
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const { data: { user } } = await supabase.auth.getUser();

  // Protect business dashboard routes
  if (request.nextUrl.pathname.startsWith("/panel") && !user) {
    const url = request.nextUrl.clone();
    url.pathname = "/giris";
    return NextResponse.redirect(url);
  }

  // Protect admin panel routes. Defense-in-depth: the (admin) layout also gates
  // client-side, but middleware enforces it server-side so a non-admin never
  // receives the admin bundle. Unauthenticated → /giris; authenticated
  // non-admin → home (matches the layout's redirect and admin-gates.spec.ts).
  if (request.nextUrl.pathname.startsWith("/yonetim")) {
    if (!user) {
      const url = request.nextUrl.clone();
      url.pathname = "/giris";
      return NextResponse.redirect(url);
    }
    const { data: profile } = await supabase
      .from("users")
      .select("user_type")
      .eq("id", user.id)
      .single();
    if (profile?.user_type !== "admin") {
      const url = request.nextUrl.clone();
      url.pathname = "/";
      return NextResponse.redirect(url);
    }
  }

  return supabaseResponse;
}
