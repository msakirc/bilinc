import { describe, it, expect, vi, beforeEach } from "vitest";

// Web review-photo DB layer: upload/list/delete + delete-review storage cleanup.
// Mirrors the mobile service methods (mobile/src/services/database.ts
// uploadReviewPhotos/getReviewPhotos/deleteReviewPhoto + deleteReview cleanup).
// The mock captures both the storage API and the PostgREST table builder.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let resolveData: any;
let tables: string[];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let inserts: any[];
let deletedTables: string[];
let selects: unknown[];
let eqs: [string, unknown][];
let orders: [string, unknown][];
let storageUploads: { bucket: string; path: string; file: unknown; opts: unknown }[];
let storageRemoves: { bucket: string; paths: string[] }[];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let uploadError: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let removeError: any;

vi.mock("./supabase/client", () => ({
  createClient: () => ({
    auth: { getSession: vi.fn().mockResolvedValue({ data: { session: { user: { id: "u1" } } } }) },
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
    from: (name: string) => {
      tables.push(name);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {
        insert: (row: unknown) => { inserts.push(row); return b; },
        delete: () => { deletedTables.push(name); return b; },
        select: (sel?: unknown) => { if (sel !== undefined) selects.push(sel); return b; },
        eq: (c: string, v: unknown) => { eqs.push([c, v]); return b; },
        order: (c: string, o: unknown) => { orders.push([c, o]); return b; },
        single: () => Promise.resolve(resolveData),
        // Thenable: awaiting any chain (insert / delete.eq / select.eq.order) resolves.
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

const PUB = (path: string) => `https://sb.co/storage/v1/object/public/review-photos/${path}`;

beforeEach(() => {
  resolveData = { data: { id: "x1" }, error: null };
  tables = [];
  inserts = [];
  deletedTables = [];
  selects = [];
  eqs = [];
  orders = [];
  storageUploads = [];
  storageRemoves = [];
  uploadError = null;
  removeError = null;
});

describe("DatabaseService.uploadReviewPhotos", () => {
  it("uploads each file to review-photos and indexes it with contiguous sort_order", async () => {
    await DatabaseService.uploadReviewPhotos("rid", [fileStub("a.png", "image/png"), fileStub("b.jpg", "image/jpeg")], 2);

    expect(storageUploads).toHaveLength(2);
    expect(storageUploads.every((u) => u.bucket === "review-photos")).toBe(true);
    expect(storageUploads[0].path).toMatch(/^reviews\/rid\/.*\.png$/);
    expect(storageUploads[1].path).toMatch(/^reviews\/rid\/.*\.jpg$/);

    expect(inserts).toHaveLength(2);
    expect(inserts[0]).toMatchObject({ review_id: "rid", sort_order: 2 });
    expect(inserts[1]).toMatchObject({ review_id: "rid", sort_order: 3 });
    expect(inserts[0].url).toContain("/review-photos/reviews/rid/");
  });

  it("defaults startOrder to 0", async () => {
    await DatabaseService.uploadReviewPhotos("rid", [fileStub("a.png", "image/png")]);
    expect(inserts[0].sort_order).toBe(0);
  });

  it("is best-effort per file: a failed upload is skipped, not thrown", async () => {
    uploadError = { message: "nope" };
    await expect(
      DatabaseService.uploadReviewPhotos("rid", [fileStub("a.png", "image/png")]),
    ).resolves.toBeUndefined();
    expect(inserts).toHaveLength(0);
  });
});

describe("DatabaseService.getReviewPhotos", () => {
  it("selects id+url from review_photos for the review, ordered by sort_order", async () => {
    resolveData = { data: [{ id: "p1", url: "u1" }, { id: "p2", url: "u2" }], error: null };
    const photos = await DatabaseService.getReviewPhotos("rid");
    expect(tables).toContain("review_photos");
    expect(selects).toContain("id, url");
    expect(eqs).toContainEqual(["review_id", "rid"]);
    expect(orders).toContainEqual(["sort_order", { ascending: true }]);
    expect(photos).toEqual([{ id: "p1", url: "u1" }, { id: "p2", url: "u2" }]);
  });

  it("throws when the select is rejected", async () => {
    resolveData = { data: null, error: { message: "boom" } };
    await expect(DatabaseService.getReviewPhotos("rid")).rejects.toMatchObject({ message: "boom" });
  });
});

describe("DatabaseService.deleteReviewPhoto", () => {
  it("removes the storage object (in-bucket path) then deletes the row", async () => {
    await DatabaseService.deleteReviewPhoto({ id: "p1", url: PUB("reviews/rid/123.png") });
    expect(storageRemoves).toContainEqual({ bucket: "review-photos", paths: ["reviews/rid/123.png"] });
    expect(deletedTables).toContain("review_photos");
    expect(eqs).toContainEqual(["id", "p1"]);
  });

  it("still deletes the row when the storage object is already gone (best-effort)", async () => {
    removeError = { message: "not found" };
    await expect(
      DatabaseService.deleteReviewPhoto({ id: "p1", url: PUB("reviews/rid/1.png") }),
    ).resolves.toBeUndefined();
    expect(deletedTables).toContain("review_photos");
  });

  it("throws when the row delete is rejected", async () => {
    resolveData = { data: null, error: { message: "denied" } };
    await expect(
      DatabaseService.deleteReviewPhoto({ id: "p1", url: PUB("reviews/rid/1.png") }),
    ).rejects.toMatchObject({ message: "denied" });
  });
});

describe("DatabaseService.deleteReview — storage cleanup", () => {
  it("removes the review's photo objects before deleting the review row", async () => {
    resolveData = { data: [{ id: "p1", url: PUB("reviews/rid/1.png") }], error: null };
    await DatabaseService.deleteReview("rid");
    expect(storageRemoves).toContainEqual({ bucket: "review-photos", paths: ["reviews/rid/1.png"] });
    expect(deletedTables).toContain("reviews");
  });

  it("still deletes the review when storage cleanup hiccups (best-effort)", async () => {
    removeError = { message: "hiccup" };
    resolveData = { data: [{ id: "p1", url: PUB("reviews/rid/1.png") }], error: null };
    await expect(DatabaseService.deleteReview("rid")).resolves.toBeUndefined();
    expect(deletedTables).toContain("reviews");
  });
});
