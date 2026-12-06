import { describe, it, expect, vi, beforeEach } from "vitest";

// Supabase client mock — chainable to match the store's query shapes:
//   from("users").select("*").eq("id", x).single()
//   from("users").insert({...})
const h = vi.hoisted(() => {
  const single = vi.fn(async () => ({ data: { id: "u1", username: "ornek" } }));
  const eq = vi.fn(() => ({ single }));
  const select = vi.fn(() => ({ eq }));
  const insert = vi.fn(async () => ({ error: null }));
  // Initial return types are widened (Error | null, { id } | null) so the
  // per-test mockResolvedValueOnce failure shapes below remain assignable.
  const auth = {
    signInWithPassword: vi.fn(async () => ({ error: null as Error | null })),
    signUp: vi.fn(async () => ({ data: { user: { id: "u1" } as { id: string } | null }, error: null as Error | null })),
    getUser: vi.fn(async () => ({ data: { user: { id: "u1" } as { id: string } | null } })),
    signOut: vi.fn(async () => ({})),
  };
  const from = vi.fn(() => ({ select, insert }));
  return { single, eq, select, insert, auth, from };
});

vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: h.auth, from: h.from }) }));

const { useAuthStore } = await import("@/store/auth");

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user: null, loading: false, initialized: false });
});

describe("signIn", () => {
  it("converts the username to a trimmed, lowercased <name>@app.com email", async () => {
    await useAuthStore.getState().signIn("  Ornek ", "pw");
    expect(h.auth.signInWithPassword).toHaveBeenCalledWith({ email: "ornek@app.com", password: "pw" });
  });

  it("loads the user profile and clears loading on success", async () => {
    await useAuthStore.getState().signIn("ornek", "pw");
    expect(useAuthStore.getState().user).toEqual({ id: "u1", username: "ornek" });
    expect(useAuthStore.getState().loading).toBe(false);
  });

  it("rethrows the auth error and resets loading (no half-open spinner)", async () => {
    h.auth.signInWithPassword.mockResolvedValueOnce({ error: new Error("invalid login") });
    await expect(useAuthStore.getState().signIn("ornek", "bad")).rejects.toThrow("invalid login");
    expect(useAuthStore.getState().loading).toBe(false);
    expect(useAuthStore.getState().user).toBeNull();
  });
});

describe("signUp", () => {
  it("registers with the derived email and inserts a users row keyed by the new id", async () => {
    h.auth.signUp.mockResolvedValueOnce({ data: { user: { id: "u2" } }, error: null });
    await useAuthStore.getState().signUp("NewUser", "pw");
    expect(h.auth.signUp).toHaveBeenCalledWith({ email: "newuser@app.com", password: "pw" });
    expect(h.insert).toHaveBeenCalledWith({ id: "u2", username: "newuser" });
  });

  it("rethrows and resets loading when sign-up fails", async () => {
    h.auth.signUp.mockResolvedValueOnce({ data: { user: null }, error: new Error("taken") });
    await expect(useAuthStore.getState().signUp("dupe", "pw")).rejects.toThrow("taken");
    expect(useAuthStore.getState().loading).toBe(false);
  });
});

describe("signOut", () => {
  it("clears the user and calls supabase signOut", async () => {
    useAuthStore.setState({ user: { id: "u1" } as never });
    await useAuthStore.getState().signOut();
    expect(h.auth.signOut).toHaveBeenCalled();
    expect(useAuthStore.getState().user).toBeNull();
  });
});

describe("initialize", () => {
  it("marks initialized with a null user when there is no session", async () => {
    h.auth.getUser.mockResolvedValueOnce({ data: { user: null } });
    await useAuthStore.getState().initialize();
    expect(useAuthStore.getState().initialized).toBe(true);
    expect(useAuthStore.getState().user).toBeNull();
  });

  it("is idempotent — a second call does no extra work once initialized", async () => {
    useAuthStore.setState({ initialized: true });
    await useAuthStore.getState().initialize();
    expect(h.auth.getUser).not.toHaveBeenCalled();
  });
});
