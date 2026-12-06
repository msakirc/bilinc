import { describe, it, expect } from "vitest";
// Import the walk from './ancestors' (no AWS SDK); CatalogListing type-only.
import { collectAncestors } from "./ancestors";
import type { CatalogListing } from "./dynamodb";

const L = (over: Partial<CatalogListing>): CatalogListing =>
  ({ id: "x", name: "x", slug: "x", entityType: "brand", rating: 0, totalReviews: 0, ...over } as CatalogListing);

const store = (map: Record<string, CatalogListing>) => async (id: string) => map[id] ?? null;

const CHAIN = () =>
  store({
    tevo: L({ id: "tevo", name: "Tevo", entityType: "brand", orgKind: "brand", owners: [{ owner_id: "demirce", valid_to: null }] }),
    demirce: L({ id: "demirce", name: "Demirçe", entityType: "brand", orgKind: "company", owners: [{ owner_id: "guc", valid_to: null }] }),
    guc: L({ id: "guc", name: "Güç Holding", entityType: "brand", orgKind: "holding", owners: [] }),
  });

describe("collectAncestors (web)", () => {
  it("product walks parentId then owners chain, tier-labeled", async () => {
    const p = L({ id: "p1", name: "Tevo Buzdolabı", entityType: "product", parentId: "tevo" });
    const anc = await collectAncestors(p, CHAIN());
    expect(anc.map((a) => [a.listingId, a.orgKind])).toEqual([["tevo", "brand"], ["demirce", "company"], ["guc", "holding"]]);
  });

  it("dealer walks brandId then owners", async () => {
    const d = L({ id: "d1", name: "Servis", entityType: "business", brandId: "tevo" });
    expect((await collectAncestors(d, CHAIN())).map((a) => a.orgKind)).toEqual(["brand", "company", "holding"]);
  });

  it("depth cap stops at maxDepth", async () => {
    const s = store({
      b: L({ id: "b", name: "B", owners: [{ owner_id: "c", valid_to: null }] }),
      c: L({ id: "c", name: "C", owners: [{ owner_id: "d", valid_to: null }] }),
      d: L({ id: "d", name: "D", owners: [] }),
    });
    const start = L({ id: "a", name: "A", entityType: "brand", owners: [{ owner_id: "b", valid_to: null }] });
    expect((await collectAncestors(start, s, 2)).map((a) => a.listingId)).toEqual(["b", "c"]);
  });

  it("cycle guard survives a->b->c->a", async () => {
    const s = store({
      a: L({ id: "a", name: "A", owners: [{ owner_id: "b", valid_to: null }] }),
      b: L({ id: "b", name: "B", owners: [{ owner_id: "c", valid_to: null }] }),
      c: L({ id: "c", name: "C", owners: [{ owner_id: "a", valid_to: null }] }),
    });
    const start = L({ id: "a", name: "A", entityType: "brand", owners: [{ owner_id: "b", valid_to: null }] });
    expect((await collectAncestors(start, s, 4)).map((a) => a.listingId)).toEqual(["b", "c"]);
  });

  it("empty owners => no ancestors", async () => {
    expect(await collectAncestors(L({ id: "x", entityType: "brand", owners: [] }), store({}))).toEqual([]);
  });

  it("all owners ended (every valid_to set) => []", async () => {
    const brand = L({ id: "br", entityType: "brand", owners: [
      { owner_id: "oldco", valid_to: "2019-01-01" },
      { owner_id: "olderco", valid_to: "2015-01-01" },
    ] });
    expect(await collectAncestors(brand, store({}))).toEqual([]);
  });

  it("missing ancestor stops cleanly", async () => {
    const brand = L({ id: "x", entityType: "brand", owners: [{ owner_id: "gone", valid_to: null }] });
    expect(await collectAncestors(brand, store({}))).toEqual([]);
  });
});
