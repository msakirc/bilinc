/**
 * Tests for owner-reply embed in getListingContent (Task 3.2 / Phase 2 residual #2).
 * Asserts that facts and reviews returned by getListingContent include the
 * ownerResponse field when the DB row carries an embedded owner_response array.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const getListingMock = vi.fn();
const collectAncestorsMock = vi.fn();

vi.mock("@/lib/catalog/dynamodb", () => ({
  getListing: (...a: unknown[]) => getListingMock(...a),
  getBrandProducts: vi.fn().mockResolvedValue([]),
  batchGetCards: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/lib/catalog/ancestors", () => ({
  collectAncestors: (...a: unknown[]) => collectAncestorsMock(...a),
}));

// Fact rows with embedded owner_response (as PostgREST returns it: one-element array).
const factRowWithReply = {
  id: "f1",
  listing_id: "child",
  statement: "test fact",
  is_flagged: false,
  fact_sources: null,
  owner_response: [{ content: "reply" }],
};
const reviewRowWithReply = {
  id: "r1",
  listing_id: "child",
  rating: 4,
  is_flagged: false,
  owner_response: [{ content: "owner review reply" }],
};
const ancestorFactWithReply = {
  id: "af1",
  listing_id: "anc1",
  statement: "ancestor fact",
  is_flagged: false,
  fact_sources: null,
  owner_response: [{ content: "ancestor reply" }],
};

// Records every .in("verification_status", ...) applied across builders so a test
// can assert the public-status filter is enforced on the fact read paths.
const statusFilters: string[][] = [];

// Chainable Supabase stub that returns rows with owner_response embedded.
// The builder discriminates own-facts vs ancestor-facts by whether .in("listing_id")
// was called (NOT the status .in()), and reviews by the table name.
function makeBuilder() {
  let table = "";
  let ancestorScoped = false;
  const b: any = {
    from: (t: string) => { table = t; return b; },
    select: () => b,
    eq: () => b,
    in: (col: string, ids: string[]) => {
      if (col === "listing_id") ancestorScoped = true;
      if (col === "verification_status") statusFilters.push(ids);
      return b;
    },
    order: () => b,
    limit: () => {
      if (table === "reviews") return Promise.resolve({ data: [reviewRowWithReply], error: null });
      if (ancestorScoped) return Promise.resolve({ data: [ancestorFactWithReply], error: null });
      return Promise.resolve({ data: [factRowWithReply], error: null });
    },
  };
  return b;
}
vi.mock("@/lib/supabase/anon", () => ({ createAnonClient: () => makeBuilder() }));

import { getListingContent } from "./listingData";
import { PUBLIC_FACT_STATUSES } from "@/lib/types";

beforeEach(() => { vi.clearAllMocks(); statusFilters.length = 0; });

describe("getListingContent owner-reply embed", () => {
  it("own fact ownerResponse is populated from embedded owner_response array", async () => {
    getListingMock.mockResolvedValue({ id: "child", entityType: "business" });
    collectAncestorsMock.mockResolvedValue([]);

    const out = await getListingContent("child");
    expect(out.facts).toHaveLength(1);
    expect(out.facts[0].ownerResponse).toBe("reply");
  });

  it("review ownerResponse is populated from embedded owner_response array", async () => {
    getListingMock.mockResolvedValue({ id: "child", entityType: "business" });
    collectAncestorsMock.mockResolvedValue([]);

    const out = await getListingContent("child");
    expect(out.reviews).toHaveLength(1);
    expect((out.reviews[0] as any).ownerResponse).toBe("owner review reply");
  });

  it("ancestor fact ownerResponse is populated and tier annotation is preserved", async () => {
    getListingMock.mockResolvedValue({ id: "child", entityType: "product", parentId: "tevo" });
    collectAncestorsMock.mockResolvedValue([
      { listingId: "anc1", name: "Demirçe", orgKind: "company" },
    ]);

    const out = await getListingContent("child");
    expect(out.ancestorFacts).toHaveLength(1);
    expect(out.ancestorFacts[0].ownerResponse).toBe("ancestor reply");
    // Tier annotation must be preserved alongside ownerResponse.
    expect(out.ancestorFacts[0].sourceTier).toBe("company");
    expect(out.ancestorFacts[0].sourceName).toBe("Demirçe");
  });

  it("filters BOTH own facts and ancestor facts to public statuses (hides needs_review)", async () => {
    getListingMock.mockResolvedValue({ id: "child", entityType: "product", parentId: "tevo" });
    collectAncestorsMock.mockResolvedValue([
      { listingId: "anc1", name: "Demirçe", orgKind: "company" },
    ]);

    await getListingContent("child");
    // own-facts query + ancestor-facts query each apply the public-status filter
    expect(statusFilters).toHaveLength(2);
    for (const f of statusFilters) expect(f).toEqual(PUBLIC_FACT_STATUSES);
    expect(PUBLIC_FACT_STATUSES).not.toContain("needs_review");
  });
});
