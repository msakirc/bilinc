import { describe, it, expect, vi, beforeEach } from "vitest";

const getListingMock = vi.fn();
const collectAncestorsMock = vi.fn();
const getBrandProductsMock = vi.fn();
const batchGetCardsMock = vi.fn();
// getListing lives in dynamodb; the walk lives in the separate ancestors module.
vi.mock("@/lib/catalog/dynamodb", () => ({
  getListing: (...a: unknown[]) => getListingMock(...a),
  getBrandProducts: (...a: unknown[]) => getBrandProductsMock(...a),
  batchGetCards: (...a: unknown[]) => batchGetCardsMock(...a),
}));
vi.mock("@/lib/catalog/ancestors", () => ({
  collectAncestors: (...a: unknown[]) => collectAncestorsMock(...a),
}));

// Chainable Supabase stub: `.from(table)` returns a builder whose terminal
// `.limit()` resolves to canned rows keyed by the filter used.
const factRowsOwn = [{ id: "own1", listing_id: "child", statement: "own", is_flagged: false }];
const factRowsAnc = [{ id: "anc1", listing_id: "demirce", statement: "labor", is_flagged: false }];
const reviewRows = [{ id: "r1", listing_id: "child", rating: 4 }];

function makeBuilder() {
  let table = "";
  let ancestorScoped = false;
  const b: any = {
    from: (t: string) => { table = t; return b; },
    select: () => b,
    eq: () => b,
    // discriminate on the ancestor id-set, NOT the verification_status filter
    in: (col: string, _ids: string[]) => { if (col === "listing_id") ancestorScoped = true; return b; },
    order: () => b,
    limit: () => {
      if (table === "reviews") return Promise.resolve({ data: reviewRows, error: null });
      if (ancestorScoped) return Promise.resolve({ data: factRowsAnc, error: null }); // ancestor query
      return Promise.resolve({ data: factRowsOwn, error: null }); // own query
    },
  };
  return b;
}
vi.mock("@/lib/supabase/anon", () => ({ createAnonClient: () => makeBuilder() }));

import { getListingContent } from "./listingData";

beforeEach(() => {
  vi.clearAllMocks();
  // Default: no subsidiaries (non-org nodes). Org node tests override this.
  getBrandProductsMock.mockResolvedValue([]);
  batchGetCardsMock.mockResolvedValue([]);
});

describe("getListingContent cascade", () => {
  it("returns own facts + tier-annotated ancestorFacts; own facts carry NO tier", async () => {
    getListingMock.mockResolvedValue({ id: "child", entityType: "product", parentId: "tevo" });
    collectAncestorsMock.mockResolvedValue([{ listingId: "demirce", name: "Demirçe", orgKind: "company" }]);

    const out = await getListingContent("child");
    expect(out.facts.map((f) => f.id)).toEqual(["own1"]);
    expect(out.facts[0].sourceTier).toBeUndefined(); // own fact -> no tier (JSON-LD safe)
    expect(out.ancestorFacts[0]).toMatchObject({ id: "anc1", sourceTier: "company", sourceName: "Demirçe" });
  });

  it("no ancestors => ancestorFacts is [] and no .in query runs", async () => {
    getListingMock.mockResolvedValue({ id: "child", entityType: "business" });
    collectAncestorsMock.mockResolvedValue([]);
    const out = await getListingContent("child");
    expect(out.ancestorFacts).toEqual([]);
    expect(out.facts.map((f) => f.id)).toEqual(["own1"]);
  });

  it("non-org node (brand) with ancestors has non-empty parents — ladder visible on leaf nodes", async () => {
    // The bug was: parents was only set inside the isOrgNode gate, so brands/products
    // never got the ancestor chain exposed even though it was computed. Fixed by
    // setting parents unconditionally (subsidiaries stays org-only).
    getListingMock.mockResolvedValue({ id: "tevo", entityType: "brand", orgKind: "brand" });
    collectAncestorsMock.mockResolvedValue([
      { listingId: "demirce", name: "Demirçe", orgKind: "company" },
      { listingId: "guc", name: "Güç Holding", orgKind: "holding" },
    ]);

    const out = await getListingContent("tevo");

    // parents must be exposed for brand node (not just company/holding)
    expect(out.parents).toBeDefined();
    expect(out.parents!.length).toBe(2);
    expect(out.parents![0].listingId).toBe("demirce");
    expect(out.parents![1].listingId).toBe("guc");

    // subsidiaries must NOT be present (brand is not an org node)
    expect(out.subsidiaries).toBeUndefined();

    // ancestorFacts are still tier-annotated
    expect(out.ancestorFacts[0]).toMatchObject({ id: "anc1", sourceTier: "company" });
  });
});

describe("getListingContent subsidiary tier hydration", () => {
  // This group validates the fix for the GSI4-parent orgKind gap:
  // getBrandProducts returns id-only cards (no orgKind, no entityType from INCLUDE
  // projection), so getListingContent now batch-fetches full META items to get
  // accurate orgKind+entityType for each subsidiary's tier chip.

  it("company node: subsidiaries carry orgKind from batchGetCards full items", async () => {
    getListingMock.mockResolvedValue({ id: "demirce", entityType: "brand", orgKind: "company" });
    collectAncestorsMock.mockResolvedValue([]);
    // GSI4 returns id-only stub cards (as from the INCLUDE projection).
    getBrandProductsMock.mockResolvedValue([
      { id: "tevo", name: "Tevo", slug: "tevo", entityType: "brand" },        // no orgKind
      { id: "demirce-tic", name: "Demirçe Tic.", slug: "demirce-tic", entityType: "brand" }, // no orgKind
    ]);
    // batchGetCards returns full META items with orgKind resolved.
    batchGetCardsMock.mockResolvedValue([
      { id: "tevo",       name: "Tevo",          slug: "tevo",       entityType: "brand",    orgKind: "brand" },
      { id: "demirce-tic", name: "Demirçe Tic.", slug: "demirce-tic", entityType: "brand",   orgKind: "company" },
    ]);

    const out = await getListingContent("demirce");

    expect(out.subsidiaries).toBeDefined();
    expect(out.subsidiaries).toHaveLength(2);

    // batchGetCards must have been called with the ids from getBrandProducts, in order.
    expect(batchGetCardsMock).toHaveBeenCalledWith(["tevo", "demirce-tic"]);

    // orgKind from the full items flows through to CompanyRoster.
    const bekoCard = out.subsidiaries!.find((s) => s.id === "tevo");
    const arcelikTicCard = out.subsidiaries!.find((s) => s.id === "demirce-tic");
    expect(bekoCard?.orgKind).toBe("brand");
    expect(arcelikTicCard?.orgKind).toBe("company");
  });

  it("subsidiary order is preserved despite BatchGetItem reordering", async () => {
    getListingMock.mockResolvedValue({ id: "guc", entityType: "brand", orgKind: "holding" });
    collectAncestorsMock.mockResolvedValue([]);
    // GSI4 returns ids in a specific order.
    getBrandProductsMock.mockResolvedValue([
      { id: "s1", name: "Sub1", slug: "s1", entityType: "brand" },
      { id: "s2", name: "Sub2", slug: "s2", entityType: "brand" },
      { id: "s3", name: "Sub3", slug: "s3", entityType: "brand" },
    ]);
    // BatchGetItem returns in a DIFFERENT order (simulating DynamoDB reordering).
    batchGetCardsMock.mockResolvedValue([
      { id: "s3", name: "Sub3", slug: "s3", entityType: "brand", orgKind: "brand" },
      { id: "s1", name: "Sub1", slug: "s1", entityType: "brand", orgKind: "company" },
      { id: "s2", name: "Sub2", slug: "s2", entityType: "brand", orgKind: "brand" },
    ]);

    const out = await getListingContent("guc");

    // Must be restored to GSI4 order (s1, s2, s3), not BatchGetItem order.
    expect(out.subsidiaries!.map((s) => s.id)).toEqual(["s1", "s2", "s3"]);
  });

  it("subsidiary missing from batchGetCards (deleted between GSI4 and batch) is dropped", async () => {
    getListingMock.mockResolvedValue({ id: "holdco", entityType: "brand", orgKind: "holding" });
    collectAncestorsMock.mockResolvedValue([]);
    getBrandProductsMock.mockResolvedValue([
      { id: "alive", name: "Alive", slug: "alive", entityType: "brand" },
      { id: "gone",  name: "Gone",  slug: "gone",  entityType: "brand" },
    ]);
    // batchGetCards only returns the one that still exists.
    batchGetCardsMock.mockResolvedValue([
      { id: "alive", name: "Alive", slug: "alive", entityType: "brand", orgKind: "brand" },
    ]);

    const out = await getListingContent("holdco");
    expect(out.subsidiaries!.map((s) => s.id)).toEqual(["alive"]);
  });

  it("holding orgKind='company' subsidiary renders tier-chip-company not tier-chip-brand", async () => {
    // End-to-end data flow test: confirms that orgKind='company' flows from
    // batchGetCards into the subsidiaries array (CompanyRoster reads it to pick
    // the tier chip via tierOf). This is the root-cause fix.
    getListingMock.mockResolvedValue({ id: "parent-co", entityType: "brand", orgKind: "company" });
    collectAncestorsMock.mockResolvedValue([]);
    getBrandProductsMock.mockResolvedValue([
      { id: "child-co", name: "Demirçe A.Ş.", slug: "demirce-as", entityType: "brand" },
    ]);
    batchGetCardsMock.mockResolvedValue([
      { id: "child-co", name: "Demirçe A.Ş.", slug: "demirce-as", entityType: "brand", orgKind: "company" },
    ]);

    const out = await getListingContent("parent-co");

    const sub = out.subsidiaries![0];
    // orgKind is set correctly — CompanyRoster will call tierOf({ orgKind: 'company', entityType: 'brand' })
    // which returns 'company', driving tier-chip-company (not tier-chip-brand).
    expect(sub.orgKind).toBe("company");
    expect(sub.entityType).toBe("brand");
  });

  it("non-org node does NOT call getBrandProducts or batchGetCards", async () => {
    getListingMock.mockResolvedValue({ id: "tevo", entityType: "brand", orgKind: "brand" });
    collectAncestorsMock.mockResolvedValue([]);

    const out = await getListingContent("tevo");

    expect(getBrandProductsMock).not.toHaveBeenCalled();
    expect(batchGetCardsMock).not.toHaveBeenCalled();
    expect(out.subsidiaries).toBeUndefined();
  });

  it("batchGetCards failure degrades to empty subsidiaries (page still renders)", async () => {
    getListingMock.mockResolvedValue({ id: "co1", entityType: "brand", orgKind: "company" });
    collectAncestorsMock.mockResolvedValue([]);
    getBrandProductsMock.mockResolvedValue([
      { id: "sub1", name: "Sub1", slug: "sub1", entityType: "brand" },
    ]);
    batchGetCardsMock.mockRejectedValue(new Error("DynamoDB unavailable"));

    const out = await getListingContent("co1");
    // Failure in the batchGetCards call is caught by .catch(() => []).
    expect(out.subsidiaries).toBeDefined();
    expect(out.subsidiaries).toHaveLength(0);
  });
});
