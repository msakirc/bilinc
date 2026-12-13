import { describe, it, expect, vi, beforeEach } from "vitest";

// Web review-photo MODERATION DB layer (M1): getPendingReviewPhotos /
// decideReviewPhoto / getPendingReviewPhotoCount. Mirrors the listing-photo
// moderation harness (rpc() for decide_review_photo, range() for pagination,
// count via head:true select).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let resolveData: any;
let tables: string[];
let selects: unknown[];
let eqs: [string, unknown][];
let orders: [string, unknown][];
let ranges: [number, number][];
let storageRemoves: { bucket: string; paths: string[] }[];
let rpcCalls: { fn: string; args: unknown }[];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let removeError: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let rpcError: any;

vi.mock("./supabase/client", () => ({
  createClient: () => ({
    storage: {
      from: (bucket: string) => ({
        remove: (paths: string[]) => {
          storageRemoves.push({ bucket, paths });
          return Promise.resolve({ error: removeError });
        },
      }),
    },
    rpc: (fn: string, args: unknown) => {
      rpcCalls.push({ fn, args });
      return Promise.resolve({ error: rpcError });
    },
    from: (name: string) => {
      tables.push(name);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {
        select: (sel?: unknown) => { if (sel !== undefined) selects.push(sel); return b; },
        eq: (c: string, v: unknown) => { eqs.push([c, v]); return b; },
        order: (c: string, o: unknown) => { orders.push([c, o]); return b; },
        range: (a: number, z: number) => { ranges.push([a, z]); return b; },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        then: (res: any, rej: any) => Promise.resolve(resolveData).then(res, rej),
      };
      return b;
    },
  }),
}));

const { DatabaseService } = await import("./database");

const PUB = (path: string) => `https://sb.co/storage/v1/object/public/review-photos/${path}`;

beforeEach(() => {
  resolveData = { data: [], error: null };
  tables = [];
  selects = [];
  eqs = [];
  orders = [];
  ranges = [];
  storageRemoves = [];
  rpcCalls = [];
  removeError = null;
  rpcError = null;
});

describe("DatabaseService.getPendingReviewPhotos", () => {
  it("filters status=pending, embeds review→listing, and paginates by range", async () => {
    resolveData = { data: [{ id: "rp1", review: { listings: { name: "Kebapçı" } } }], error: null };
    const rows = await DatabaseService.getPendingReviewPhotos(50, 50);
    expect(tables).toContain("review_photos");
    expect(eqs).toContainEqual(["status", "pending"]);
    expect(orders).toContainEqual(["created_at", { ascending: false }]);
    expect(ranges).toContainEqual([50, 99]);
    expect(rows[0].review).toMatchObject({ listings: { name: "Kebapçı" } });
  });

  it("throws when the select is rejected", async () => {
    resolveData = { data: null, error: { message: "boom" } };
    await expect(DatabaseService.getPendingReviewPhotos()).rejects.toMatchObject({ message: "boom" });
  });
});

describe("DatabaseService.decideReviewPhoto", () => {
  it("approves via decide_review_photo RPC without touching storage", async () => {
    await DatabaseService.decideReviewPhoto({ id: "rp1", url: PUB("reviews/r1/1.webp") }, "active");
    expect(rpcCalls).toContainEqual({ fn: "decide_review_photo", args: { p_photo: "rp1", p_status: "active" } });
    expect(storageRemoves).toHaveLength(0);
  });

  it("rejects AND purges the storage object (in-bucket path)", async () => {
    await DatabaseService.decideReviewPhoto({ id: "rp1", url: PUB("reviews/r1/1.webp") }, "rejected");
    expect(rpcCalls[0]).toMatchObject({ args: { p_status: "rejected" } });
    expect(storageRemoves).toContainEqual({ bucket: "review-photos", paths: ["reviews/r1/1.webp"] });
  });

  it("surfaces RPC errors and does not purge storage on failure", async () => {
    rpcError = { message: "not authorized" };
    await expect(
      DatabaseService.decideReviewPhoto({ id: "rp1", url: PUB("reviews/r1/1.webp") }, "rejected"),
    ).rejects.toMatchObject({ message: "not authorized" });
    expect(storageRemoves).toHaveLength(0);
  });

  it("still resolves when the storage object is already gone (best-effort purge)", async () => {
    removeError = { message: "not found" };
    await expect(
      DatabaseService.decideReviewPhoto({ id: "rp1", url: PUB("reviews/r1/1.webp") }, "rejected"),
    ).resolves.toBeUndefined();
  });
});

describe("DatabaseService.getPendingReviewPhotoCount", () => {
  it("returns the exact pending count", async () => {
    resolveData = { count: 7, error: null };
    expect(await DatabaseService.getPendingReviewPhotoCount()).toBe(7);
    expect(eqs).toContainEqual(["status", "pending"]);
  });

  it("returns 0 on error rather than throwing", async () => {
    resolveData = { count: null, error: { message: "denied" } };
    expect(await DatabaseService.getPendingReviewPhotoCount()).toBe(0);
  });
});
