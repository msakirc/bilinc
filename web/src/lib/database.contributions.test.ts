import { describe, it, expect, vi, beforeEach } from "vitest";

// Edit-parity DB layer: fact evidence on create, updateReview/updateFact author
// edits, and the vote-count embeds that power the edit-lock gate. Mirrors the
// mobile methods (mobile/src/services/database.ts updateReview/updateFact).

const getSession = vi.fn();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let lastInsert: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let lastUpdate: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let lastSelect: any;
let lastTable: string | undefined;
let lastEq: [string, unknown][];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let resolveData: any;

vi.mock("./supabase/client", () => ({
  createClient: () => ({
    auth: { getSession },
    from: (name: string) => {
      lastTable = name;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const builder: any = {
        insert: (row: unknown) => { lastInsert = row; return builder; },
        update: (patch: unknown) => { lastUpdate = patch; return builder; },
        select: (sel?: unknown) => { if (sel !== undefined) lastSelect = sel; return builder; },
        eq: (col: string, val: unknown) => { lastEq.push([col, val]); return builder; },
        order: () => builder,
        limit: () => Promise.resolve(resolveData),
        single: () => Promise.resolve(resolveData),
      };
      return builder;
    },
  }),
}));

const { DatabaseService } = await import("./database");

beforeEach(() => {
  getSession.mockReset().mockResolvedValue({ data: { session: { user: { id: "u1" } } } });
  lastInsert = undefined;
  lastUpdate = undefined;
  lastSelect = undefined;
  lastTable = undefined;
  lastEq = [];
  resolveData = { data: { id: "x1" }, error: null };
});

describe("DatabaseService.submitFact — evidence", () => {
  it("forwards a trimmed evidence_url when provided", async () => {
    await DatabaseService.submitFact({ listingId: "L1", statement: "s".repeat(20), category: "safety", evidenceUrl: "  https://x.com  " });
    expect(lastInsert).toMatchObject({ evidence_url: "https://x.com", listing_id: "L1", user_id: "u1" });
  });

  it("maps a blank evidence link to null", async () => {
    await DatabaseService.submitFact({ listingId: "L1", statement: "s".repeat(20), category: "safety", evidenceUrl: "   " });
    expect(lastInsert.evidence_url).toBeNull();
  });

  it("omits evidence_url entirely when unmanaged (undefined)", async () => {
    await DatabaseService.submitFact({ listingId: "L1", statement: "s".repeat(20), category: "safety" });
    expect(lastInsert).not.toHaveProperty("evidence_url");
  });
});

describe("DatabaseService.updateReview", () => {
  it("updates the reviews row by id (not inserts)", async () => {
    await DatabaseService.updateReview("r1", { rating: 4, content: "the body", title: "hi" });
    expect(lastTable).toBe("reviews");
    expect(lastEq).toContainEqual(["id", "r1"]);
    expect(lastUpdate).toEqual({ rating: 4, content: "the body", title: "hi" });
    expect(lastInsert).toBeUndefined();
  });

  it("sends title: null (not undefined) so a cleared title actually clears", async () => {
    await DatabaseService.updateReview("r1", { rating: 4, content: "body", title: null });
    expect(lastUpdate.title).toBeNull();
    // omitting title also coerces to null on the update path
    await DatabaseService.updateReview("r1", { rating: 4, content: "body" });
    expect(lastUpdate.title).toBeNull();
  });

  it("throws when the update is rejected (e.g. edit-lock trigger)", async () => {
    resolveData = { data: null, error: { message: "review_locked: has votes" } };
    await expect(
      DatabaseService.updateReview("r1", { rating: 4, content: "body" }),
    ).rejects.toMatchObject({ message: "review_locked: has votes" });
  });
});

describe("DatabaseService.updateFact", () => {
  it("patches statement+category and evidence_url on the facts row by id", async () => {
    await DatabaseService.updateFact("f1", { statement: "s".repeat(20), category: "health", evidenceUrl: "https://e.co" });
    expect(lastTable).toBe("facts");
    expect(lastEq).toContainEqual(["id", "f1"]);
    expect(lastUpdate).toMatchObject({ statement: "s".repeat(20), category: "health", evidence_url: "https://e.co" });
    expect(lastInsert).toBeUndefined();
  });

  it("clears evidence_url to null when blank", async () => {
    await DatabaseService.updateFact("f1", { statement: "s".repeat(20), category: "health", evidenceUrl: "" });
    expect(lastUpdate.evidence_url).toBeNull();
  });

  it("omits evidence_url when unmanaged (undefined)", async () => {
    await DatabaseService.updateFact("f1", { statement: "s".repeat(20), category: "health" });
    expect(lastUpdate).not.toHaveProperty("evidence_url");
  });
});

describe("single-row prefill fetch (getReview / getFact)", () => {
  it("getReview reads the reviews row + lock embed by id", async () => {
    resolveData = { data: { id: "r1", rating: 3, review_votes: [{ count: 0 }] }, error: null };
    const row = await DatabaseService.getReview("r1");
    expect(lastTable).toBe("reviews");
    expect(lastEq).toContainEqual(["id", "r1"]);
    expect(lastSelect).toContain("review_votes(count)");
    expect(row).toMatchObject({ id: "r1" });
  });

  it("getFact reads the facts row + lock embeds by id", async () => {
    resolveData = { data: { id: "f1", fact_checks: [{ count: 0 }], fact_votes: [{ count: 0 }] }, error: null };
    await DatabaseService.getFact("f1");
    expect(lastTable).toBe("facts");
    expect(lastSelect).toContain("fact_checks(count)");
    expect(lastSelect).toContain("fact_votes(count)");
  });

  it("returns null (no throw) when the row is missing (PGRST116)", async () => {
    resolveData = { data: null, error: { code: "PGRST116", message: "no rows" } };
    await expect(DatabaseService.getReview("gone")).resolves.toBeNull();
    await expect(DatabaseService.getFact("gone")).resolves.toBeNull();
  });

  it("throws on a non-PGRST116 error", async () => {
    resolveData = { data: null, error: { code: "42501", message: "denied" } };
    await expect(DatabaseService.getReview("r1")).rejects.toMatchObject({ code: "42501" });
  });
});

describe("edit-lock embeds", () => {
  it("getUserReviews requests the review_votes count", async () => {
    resolveData = { data: [], error: null };
    await DatabaseService.getUserReviews("u1");
    expect(lastSelect).toContain("review_votes(count)");
  });

  it("getUserFacts requests fact_checks + fact_votes counts", async () => {
    resolveData = { data: [], error: null };
    await DatabaseService.getUserFacts("u1");
    expect(lastSelect).toContain("fact_checks(count)");
    expect(lastSelect).toContain("fact_votes(count)");
  });
});
