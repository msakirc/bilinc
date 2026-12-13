import { describe, it, expect, vi, beforeEach } from "vitest";

// Admin approve route for storefront (listing) photos — Handoff-C Task 5. On
// approve of a Supabase-hosted upload it copies the bytes to R2 and repoints the
// url (atomic status+url via decide_listing_photo's p_new_url); external hotlinks
// (Panoramax etc.) approve as-is. The client admin layout is NOT a security
// boundary, so the route re-checks admin server-side (users.user_type).

interface State {
  user: { id: string } | null;
  meRow: { user_type: string } | null;
  photoRow: { id: string; url: string; source: string; status: string } | null;
  loadError: unknown;
  rpcError: unknown;
  removeError: unknown;
  r2ok: boolean;
  fetchOk: boolean;
  rpcCalls: { fn: string; args: Record<string, unknown> }[];
  removes: { bucket: string; paths: string[] }[];
}

let state: State;
const putToR2 = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
    from: (table: string) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {
        select: () => b,
        eq: () => b,
        single: async () => {
          if (table === "users") return { data: state.meRow, error: null };
          if (table === "listing_photos") return { data: state.photoRow, error: state.loadError };
          return { data: null, error: null };
        },
      };
      return b;
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, args });
      return { error: state.rpcError };
    },
    storage: {
      from: (bucket: string) => ({
        remove: async (paths: string[]) => {
          state.removes.push({ bucket, paths });
          return { error: state.removeError };
        },
      }),
    },
  }),
}));

vi.mock("@/lib/r2", () => ({
  putToR2: (...args: unknown[]) => putToR2(...args),
  r2PublicUrl: (key: string) => `https://img.test/${key}`,
  r2Configured: () => state.r2ok,
}));

const { POST } = await import("./route");

const SB_URL = "https://sb.co/storage/v1/object/public/listing-photos/listings/l1/1.webp";

function req(body: unknown): Request {
  return new Request("http://x/api/admin/listing-photos/approve", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  putToR2.mockReset();
  putToR2.mockResolvedValue(undefined);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: state.fetchOk,
      headers: { get: () => "image/webp" },
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    })),
  );
  state = {
    user: { id: "admin1" },
    meRow: { user_type: "admin" },
    photoRow: { id: "p1", url: SB_URL, source: "user", status: "pending" },
    loadError: null,
    rpcError: null,
    removeError: null,
    r2ok: true,
    fetchOk: true,
    rpcCalls: [],
    removes: [],
  };
});

describe("POST /api/admin/listing-photos/approve", () => {
  it("401 when unauthenticated (no R2 work)", async () => {
    state.user = null;
    const res = await POST(req({ id: "p1" }));
    expect(res.status).toBe(401);
    expect(putToR2).not.toHaveBeenCalled();
  });

  it("403 when the caller is not an admin (client layout is not a gate)", async () => {
    state.meRow = { user_type: "user" };
    const res = await POST(req({ id: "p1" }));
    expect(res.status).toBe(403);
    expect(putToR2).not.toHaveBeenCalled();
    expect(state.rpcCalls).toHaveLength(0);
  });

  it("400 when id is missing", async () => {
    const res = await POST(req({}));
    expect(res.status).toBe(400);
  });

  it("404 when the photo does not exist", async () => {
    state.photoRow = null;
    const res = await POST(req({ id: "p1" }));
    expect(res.status).toBe(404);
  });

  it("rehosts a Supabase upload: R2 put, atomic approve+url repoint, purge original", async () => {
    const res = await POST(req({ id: "p1" }));
    expect(res.status).toBe(200);
    expect(putToR2).toHaveBeenCalledTimes(1);
    expect(putToR2.mock.calls[0][1]).toBe("listings/l1/1.webp");
    expect(putToR2.mock.calls[0][2]).toBe("image/webp");
    expect(state.rpcCalls[0]).toEqual({
      fn: "decide_listing_photo",
      args: { p_photo: "p1", p_status: "active", p_new_url: "https://img.test/listings/l1/1.webp" },
    });
    expect(state.removes).toContainEqual({ bucket: "listing-photos", paths: ["listings/l1/1.webp"] });
    const json = await res.json();
    expect(json).toMatchObject({ ok: true, url: "https://img.test/listings/l1/1.webp" });
  });

  it("approves an external hotlink (Panoramax) as-is: no R2, no url rewrite", async () => {
    state.photoRow = { id: "p1", url: "https://panoramax.osm.fr/pic/abc/sd.jpg", source: "panoramax", status: "pending" };
    const res = await POST(req({ id: "p1" }));
    expect(res.status).toBe(200);
    expect(putToR2).not.toHaveBeenCalled();
    expect(state.rpcCalls[0].args).toEqual({ p_photo: "p1", p_status: "active" });
    expect(state.rpcCalls[0].args).not.toHaveProperty("p_new_url");
  });

  it("503 when R2 is not configured (rehostable photo) — never approves half-done", async () => {
    state.r2ok = false;
    const res = await POST(req({ id: "p1" }));
    expect(res.status).toBe(503);
    expect(putToR2).not.toHaveBeenCalled();
    expect(state.rpcCalls).toHaveLength(0);
  });

  it("502 when the R2 upload fails — photo stays pending (not approved)", async () => {
    putToR2.mockRejectedValue(new Error("r2 down"));
    const res = await POST(req({ id: "p1" }));
    expect(res.status).toBe(502);
    expect(state.rpcCalls).toHaveLength(0);
  });

  it("502 when the source bytes can't be fetched", async () => {
    state.fetchOk = false;
    const res = await POST(req({ id: "p1" }));
    expect(res.status).toBe(502);
    expect(putToR2).not.toHaveBeenCalled();
    expect(state.rpcCalls).toHaveLength(0);
  });

  it("500 when the approve RPC errors", async () => {
    state.rpcError = { message: "not authorized" };
    const res = await POST(req({ id: "p1" }));
    expect(res.status).toBe(500);
  });
});
