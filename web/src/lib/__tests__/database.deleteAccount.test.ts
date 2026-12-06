import { vi, test, expect, beforeEach, describe } from "vitest";

// Web account-deletion + KVKK Storage erasure. Mirrors mobile database.purge.test.ts.
const state = {
  session: null as any,
  reviews: { data: [] as { id: string }[], error: null as any },
  listingPhotos: { data: [] as { id: string; url: string }[], error: null as any },
  lists: {} as Record<string, any[]>,
  removed: [] as string[][],
  deletedIn: [] as { table: string; ids: string[] }[],
  rpcCalls: [] as any[],
};

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { getSession: async () => ({ data: { session: state.session } }) },
    from: (t: string) => ({
      select: () => ({ eq: () => ({ range: async () => (t === "listing_photos" ? state.listingPhotos : state.reviews) }) }),
      delete: () => ({ in: async (_col: string, ids: string[]) => { state.deletedIn.push({ table: t, ids }); return { error: null }; } }),
    }),
    rpc: (fn: string, params?: any) => {
      state.rpcCalls.push([fn, params]);
      return { error: null };
    },
    storage: {
      from: (bucket: string) => ({
        list: async (prefix: string) => ({ data: state.lists[`${bucket}:${prefix}`] ?? [], error: null }),
        remove: async (paths: string[]) => {
          state.removed.push(paths);
          return { error: null };
        },
      }),
    },
  }),
}));

const { DatabaseService } = await import("@/lib/database");

beforeEach(() => {
  state.session = null;
  state.reviews = { data: [], error: null };
  state.listingPhotos = { data: [], error: null };
  state.lists = {};
  state.removed = [];
  state.deletedIn = [];
  state.rpcCalls = [];
});

describe("account deletion", () => {
  test("deleteAccount calls the delete_account RPC (no spoofable param)", async () => {
    await DatabaseService.deleteAccount();
    expect(state.rpcCalls).toContainEqual(["delete_account", undefined]);
  });

  test("purgeMyStorage no-ops without a session", async () => {
    await DatabaseService.purgeMyStorage();
    expect(state.removed).toEqual([]);
  });

  test("purgeMyStorage recursively removes verification + each review's photos", async () => {
    state.session = { user: { id: "u1" } };
    state.reviews = { data: [{ id: "r1" }], error: null };
    state.lists["bilinc-verification:u1"] = [{ name: "c1", id: null }]; // folder
    state.lists["bilinc-verification:u1/c1"] = [{ name: "video.mp4", id: "v" }];
    state.lists["review-photos:reviews/r1"] = [{ name: "1.jpg", id: "p" }];

    await DatabaseService.purgeMyStorage();

    const flat = state.removed.flat();
    expect(flat).toContain("u1/c1/video.mp4");
    expect(flat).toContain("reviews/r1/1.jpg");
  });

  test("purgeMyStorage erases the user's contributed storefront photos (blob + row)", async () => {
    state.session = { user: { id: "u1" } };
    state.listingPhotos = {
      data: [{ id: "lp1", url: "https://sb.co/storage/v1/object/public/listing-photos/listings/L1/9.webp" }],
      error: null,
    };

    await DatabaseService.purgeMyStorage();

    // blob removed from the listing-photos bucket…
    expect(state.removed.flat()).toContain("listings/L1/9.webp");
    // …and the row deleted so no active photo points at the erased object.
    expect(state.deletedIn).toContainEqual({ table: "listing_photos", ids: ["lp1"] });
  });
});
