import { describe, it, expect, vi, beforeEach } from "vitest";

// Web storefront (listing) photo WRITE + MODERATION DB layer (Handoff C):
// uploadListingPhotos / getListingPhotosForOwner / deleteListingPhoto /
// getPendingListingPhotos / decideListingPhoto. Mirrors the review-photo test
// harness; adds rpc() (for decide_listing_photo) and range() to the builder.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let resolveData: any;
let tables: string[];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let inserts: any[];
let deletedTables: string[];
let selects: unknown[];
let eqs: [string, unknown][];
let orders: [string, unknown][];
let ranges: [number, number][];
let storageUploads: { bucket: string; path: string; file: unknown; opts: unknown }[];
let storageRemoves: { bucket: string; paths: string[] }[];
let rpcCalls: { fn: string; args: unknown }[];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let uploadError: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let removeError: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let rpcError: any;

vi.mock("./supabase/client", () => ({
  createClient: () => ({
    storage: {
      from: (bucket: string) => ({
        upload: (path: string, file: unknown, opts: unknown) => {
          storageUploads.push({ bucket, path, file, opts });
          return Promise.resolve({ error: uploadError });
        },
        remove: (paths: string[]) => {
          storageRemoves.push({ bucket, paths });
          return Promise.resolve({ error: removeError });
        },
        getPublicUrl: (path: string) => ({
          data: { publicUrl: `https://sb.co/storage/v1/object/public/${bucket}/${path}` },
        }),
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
        insert: (row: unknown) => { inserts.push(row); return b; },
        delete: () => { deletedTables.push(name); return b; },
        select: (sel?: unknown) => { if (sel !== undefined) selects.push(sel); return b; },
        eq: (c: string, v: unknown) => { eqs.push([c, v]); return b; },
        order: (c: string, o: unknown) => { orders.push([c, o]); return b; },
        range: (a: number, z: number) => { ranges.push([a, z]); return b; },
        limit: () => b,
        single: () => Promise.resolve(resolveData),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        then: (res: any, rej: any) => Promise.resolve(resolveData).then(res, rej),
      };
      return b;
    },
  }),
}));

const { DatabaseService } = await import("./database");

function fileStub(name: string, type: string): File {
  return { name, type } as unknown as File;
}

const PUB = (path: string) => `https://sb.co/storage/v1/object/public/listing-photos/${path}`;

beforeEach(() => {
  resolveData = { data: { id: "x1" }, error: null };
  tables = [];
  inserts = [];
  deletedTables = [];
  selects = [];
  eqs = [];
  orders = [];
  ranges = [];
  storageUploads = [];
  storageRemoves = [];
  rpcCalls = [];
  uploadError = null;
  removeError = null;
  rpcError = null;
});

describe("DatabaseService.uploadListingPhotos", () => {
  it("uploads each file to listing-photos and indexes it with owner source + contiguous sort_order", async () => {
    await DatabaseService.uploadListingPhotos(
      "lid",
      [fileStub("a.webp", "image/webp"), fileStub("b.jpg", "image/jpeg")],
      "owner1",
      "owner",
      2,
    );

    expect(storageUploads).toHaveLength(2);
    expect(storageUploads.every((u) => u.bucket === "listing-photos")).toBe(true);
    expect(storageUploads[0].path).toMatch(/^listings\/lid\/.*\.webp$/);
    expect(storageUploads[1].path).toMatch(/^listings\/lid\/.*\.jpg$/);

    expect(inserts).toHaveLength(2);
    expect(inserts[0]).toMatchObject({ listing_id: "lid", uploaded_by: "owner1", source: "owner", sort_order: 2 });
    expect(inserts[1]).toMatchObject({ listing_id: "lid", sort_order: 3 });
    expect(inserts[0].url).toContain("/listing-photos/listings/lid/");
  });

  it("never sets is_primary or status on insert (S1 collision + source-gate owns status)", async () => {
    await DatabaseService.uploadListingPhotos("lid", [fileStub("a.webp", "image/webp")], "owner1");
    expect(inserts[0]).not.toHaveProperty("is_primary");
    expect(inserts[0]).not.toHaveProperty("status");
    expect(inserts[0].source).toBe("owner"); // default source
  });

  it("is best-effort per file: a failed upload is skipped, not thrown", async () => {
    uploadError = { message: "nope" };
    await expect(
      DatabaseService.uploadListingPhotos("lid", [fileStub("a.webp", "image/webp")], "owner1"),
    ).resolves.toBeUndefined();
    expect(inserts).toHaveLength(0);
  });
});

describe("DatabaseService.getListingPhotosForOwner", () => {
  it("selects the listing's photos WITHOUT a status filter (owner sees pending too)", async () => {
    resolveData = { data: [{ id: "p1", status: "pending" }], error: null };
    const photos = await DatabaseService.getListingPhotosForOwner("lid");
    expect(tables).toContain("listing_photos");
    expect(eqs).toContainEqual(["listing_id", "lid"]);
    expect(eqs).not.toContainEqual(["status", "active"]);
    expect(photos).toEqual([{ id: "p1", status: "pending" }]);
  });
});

describe("DatabaseService.deleteListingPhoto", () => {
  it("removes the storage object (in-bucket path) then deletes the row", async () => {
    await DatabaseService.deleteListingPhoto({ id: "p1", url: PUB("listings/lid/123.webp") });
    expect(storageRemoves).toContainEqual({ bucket: "listing-photos", paths: ["listings/lid/123.webp"] });
    expect(deletedTables).toContain("listing_photos");
    expect(eqs).toContainEqual(["id", "p1"]);
  });

  it("still deletes the row when the storage object is already gone (best-effort)", async () => {
    removeError = { message: "not found" };
    await expect(
      DatabaseService.deleteListingPhoto({ id: "p1", url: PUB("listings/lid/1.webp") }),
    ).resolves.toBeUndefined();
    expect(deletedTables).toContain("listing_photos");
  });
});

describe("DatabaseService.getPendingListingPhotos", () => {
  it("filters status=pending, joins the parent listing, and paginates by range", async () => {
    resolveData = { data: [{ id: "p1", listing: { id: "lid", name: "Kebapçı" } }], error: null };
    const rows = await DatabaseService.getPendingListingPhotos(50, 50);
    expect(tables).toContain("listing_photos");
    expect(eqs).toContainEqual(["status", "pending"]);
    expect(ranges).toContainEqual([50, 99]);
    expect(rows[0].listing).toMatchObject({ name: "Kebapçı" });
  });
});

describe("DatabaseService.decideListingPhoto", () => {
  it("approves via the server rehost route — no direct RPC/storage from the client", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }));
    vi.stubGlobal("fetch", fetchMock);
    await DatabaseService.decideListingPhoto({ id: "p1", url: PUB("listings/lid/1.webp") }, "active");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/listing-photos/approve",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ id: "p1" }) }),
    );
    expect(rpcCalls).toHaveLength(0);
    expect(storageRemoves).toHaveLength(0);
    vi.unstubAllGlobals();
  });

  it("throws when the approve route fails (photo stays pending)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 502, json: async () => ({}) })));
    await expect(
      DatabaseService.decideListingPhoto({ id: "p1", url: PUB("listings/lid/1.webp") }, "active"),
    ).rejects.toThrow(/approve failed: 502/);
    vi.unstubAllGlobals();
  });

  it("rejects AND purges the storage object (in-bucket path)", async () => {
    await DatabaseService.decideListingPhoto({ id: "p1", url: PUB("listings/lid/1.webp") }, "rejected");
    expect(rpcCalls[0]).toMatchObject({ args: { p_status: "rejected" } });
    expect(storageRemoves).toContainEqual({ bucket: "listing-photos", paths: ["listings/lid/1.webp"] });
  });

  it("surfaces RPC errors and does not purge storage on failure", async () => {
    rpcError = { message: "not authorized" };
    await expect(
      DatabaseService.decideListingPhoto({ id: "p1", url: PUB("listings/lid/1.webp") }, "rejected"),
    ).rejects.toMatchObject({ message: "not authorized" });
    expect(storageRemoves).toHaveLength(0);
  });

  it("still resolves when the storage object is already gone (best-effort purge)", async () => {
    removeError = { message: "not found" };
    await expect(
      DatabaseService.decideListingPhoto({ id: "p1", url: PUB("listings/lid/1.webp") }, "rejected"),
    ).resolves.toBeUndefined();
  });
});
