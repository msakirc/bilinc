import { vi, test, expect, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// Unit coverage for the admin/business route gate in updateSession. Previously
// only covered by Playwright e2e (admin-gates.spec.ts), which needs a live
// staging session. Here we mock @supabase/ssr so the redirect branches run in
// the node test tier.

const state = vi.hoisted(() => ({
  user: null as null | { id: string },
  profile: null as null | { user_type: string },
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: state.user } }) },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({ data: state.profile, error: null }),
        }),
      }),
    }),
  }),
}));

const { updateSession } = await import("@/lib/supabase/middleware");

function req(path: string) {
  return new NextRequest(new URL(`http://localhost:3000${path}`));
}

beforeEach(() => {
  state.user = null;
  state.profile = null;
});

test("unauthenticated /yonetim deep-link → redirect to /giris", async () => {
  const res = await updateSession(req("/yonetim/talepler"));
  expect(res.status).toBe(307);
  expect(res.headers.get("location")).toBe("http://localhost:3000/giris");
});

test("authenticated non-admin /yonetim → redirect home", async () => {
  state.user = { id: "u1" };
  state.profile = { user_type: "consumer" };
  const res = await updateSession(req("/yonetim"));
  expect(res.status).toBe(307);
  expect(res.headers.get("location")).toBe("http://localhost:3000/");
});

test("authenticated business_owner /yonetim → redirect home (not admin)", async () => {
  state.user = { id: "u2" };
  state.profile = { user_type: "business_owner" };
  const res = await updateSession(req("/yonetim/kullanicilar"));
  expect(res.headers.get("location")).toBe("http://localhost:3000/");
});

test("missing profile row is treated as non-admin → redirect home", async () => {
  state.user = { id: "u3" };
  state.profile = null;
  const res = await updateSession(req("/yonetim"));
  expect(res.headers.get("location")).toBe("http://localhost:3000/");
});

test("admin /yonetim → passes through (no redirect)", async () => {
  state.user = { id: "admin1" };
  state.profile = { user_type: "admin" };
  const res = await updateSession(req("/yonetim"));
  expect(res.status).toBe(200);
  expect(res.headers.get("location")).toBeNull();
});

test("unauthenticated /panel → redirect to /giris", async () => {
  const res = await updateSession(req("/panel"));
  expect(res.status).toBe(307);
  expect(res.headers.get("location")).toBe("http://localhost:3000/giris");
});

test("authenticated /panel passes through (no admin requirement)", async () => {
  state.user = { id: "owner1" };
  const res = await updateSession(req("/panel"));
  expect(res.status).toBe(200);
});

test("public route passes through without auth", async () => {
  const res = await updateSession(req("/kesfet"));
  expect(res.status).toBe(200);
  expect(res.headers.get("location")).toBeNull();
});
