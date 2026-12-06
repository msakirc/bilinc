import { describe, it, expect, vi, beforeEach } from "vitest";

// Light NextResponse shim so we read body/status without booting Next internals.
vi.mock("next/server", () => ({
  NextResponse: {
    json: (data: unknown, init?: { status?: number }) => ({
      status: init?.status ?? 200,
      json: async () => data,
    }),
  },
}));

// Mock only the data layer; the real (already-tested) mappers run end-to-end.
const proxy = vi.hoisted(() => ({
  searchListings: vi.fn(),
  searchNearby: vi.fn(),
  searchSuggestions: vi.fn(),
}));
const catalog = vi.hoisted(() => ({
  browseByCategory: vi.fn(),
  browseByCityCategory: vi.fn(),
  getRecentByType: vi.fn(),
  getPopularBrands: vi.fn(),
  getListing: vi.fn(),
  batchGetCards: vi.fn(),
}));
// Controllable Supabase anon client — only rpc() is used by the trending route.
const supabaseRpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/search/proxy", () => proxy);
vi.mock("@/lib/catalog/dynamodb", () => catalog);
vi.mock("@/lib/supabase/anon", () => ({
  createAnonClient: () => ({ rpc: supabaseRpc }),
}));

const { POST: searchPOST } = await import("./search/route");
const { POST: nearbyPOST } = await import("./nearby/route");
const { POST: browsePOST } = await import("./browse/route");
const { POST: suggestPOST } = await import("./suggest/route");
const { GET: recentGET } = await import("./recent/route");
const { GET: trendingGET } = await import("./trending/route");
const { GET: brandsGET } = await import("./popular-brands/route");
const { GET: listingGET } = await import("./listing/[id]/route");
const { GET: batchGET } = await import("./batch/route");

const req = (body: unknown): Request => ({ json: async () => body }) as unknown as Request;
const getReq = (url: string): Request => ({ url }) as unknown as Request;
const badJsonReq = (): Request =>
  ({
    json: async () => {
      throw new Error("not json");
    },
  }) as unknown as Request;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/catalog/search", () => {
  it("forwards filters to the proxy and returns mapped (snake_case) results", async () => {
    proxy.searchListings.mockResolvedValue([
      { id: "1", name: "Acme", entityType: "business", cityCode: "34", rating: 4.2, totalReviews: 9 },
    ]);
    const res = await searchPOST(req({ query: "acme", cityCode: "34", limit: 5 }));
    expect(proxy.searchListings).toHaveBeenCalledWith("acme", expect.objectContaining({ cityCode: "34", limit: 5 }));
    const body = await res.json();
    expect(body[0]).toMatchObject({ id: "1", name: "Acme", entity_type: "business", average_rating: 4.2, total_reviews: 9 });
  });

  it("defaults a missing query to '' rather than passing undefined", async () => {
    proxy.searchListings.mockResolvedValue([]);
    await searchPOST(req({}));
    expect(proxy.searchListings).toHaveBeenCalledWith("", expect.any(Object));
  });

  it("degrades to [] with status 200 when the proxy throws", async () => {
    proxy.searchListings.mockRejectedValue(new Error("aws down"));
    const res = await searchPOST(req({ query: "x" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
  });
});

describe("POST /api/catalog/nearby", () => {
  it("rejects a request with non-numeric lat/lng — returns [] without hitting the proxy", async () => {
    const res = await nearbyPOST(req({ lat: "41", lng: null }));
    expect(proxy.searchNearby).not.toHaveBeenCalled();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
  });

  it("applies the business filter + default radius/limit and passes raw results through", async () => {
    proxy.searchNearby.mockResolvedValue([{ id: "1", name: "Near", distanceKm: 0.4 }]);
    const res = await nearbyPOST(req({ lat: 41, lng: 29 }));
    expect(proxy.searchNearby).toHaveBeenCalledWith(41, 29, { entityType: "business", radiusKm: 10, limit: 9 });
    expect(await res.json()).toEqual([{ id: "1", name: "Near", distanceKm: 0.4 }]);
  });
});

describe("POST /api/catalog/browse", () => {
  const card = { id: "1", name: "Cafe", slug: "cafe", entityType: "business", cityCode: "34", rating: 5, totalReviews: 2 };

  it("uses the city+category index when cityCode is present", async () => {
    catalog.browseByCityCategory.mockResolvedValue({ items: [card] });
    const res = await browsePOST(req({ categorySlug: "kafe", cityCode: "34", limit: 7 }));
    expect(catalog.browseByCityCategory).toHaveBeenCalledWith("34", "kafe", 7);
    expect(catalog.browseByCategory).not.toHaveBeenCalled();
    expect((await res.json())[0]).toMatchObject({ id: "1", slug: "cafe", entity_type: "business", average_rating: 5 });
  });

  it("falls back to category-only browse (default limit 20) when no cityCode", async () => {
    catalog.browseByCategory.mockResolvedValue({ items: [] });
    await browsePOST(req({ categorySlug: "market" }));
    expect(catalog.browseByCategory).toHaveBeenCalledWith("market", 20);
  });

  it("swallows a malformed JSON body and degrades to []", async () => {
    catalog.browseByCategory.mockResolvedValue({ items: [] });
    const res = await browsePOST(badJsonReq());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
  });
});

describe("POST /api/catalog/suggest", () => {
  it("maps proxy suggestions to web shape (match_type 'name') with default limit 10", async () => {
    proxy.searchSuggestions.mockResolvedValue([{ id: "1", name: "Acme", entityType: "brand", categorySlug: "x" }]);
    const res = await suggestPOST(req({ query: "ac" }));
    expect(proxy.searchSuggestions).toHaveBeenCalledWith("ac", 10);
    expect((await res.json())[0]).toMatchObject({ id: "1", name: "Acme", entity_type: "brand", match_type: "name" });
  });

  it("degrades to [] when the proxy throws", async () => {
    proxy.searchSuggestions.mockRejectedValue(new Error("down"));
    expect(await (await suggestPOST(req({ query: "x" }))).json()).toEqual([]);
  });
});

describe("GET /api/catalog/recent", () => {
  it("reads type/limit from the query string and maps cards to listings", async () => {
    catalog.getRecentByType.mockResolvedValue([
      { id: "1", name: "Shop", slug: "shop", entityType: "business", cityCode: "34", rating: 4, totalReviews: 1 },
    ]);
    const res = await recentGET(getReq("http://x/api/catalog/recent?type=brand&limit=3"));
    expect(catalog.getRecentByType).toHaveBeenCalledWith("brand", 3);
    expect((await res.json())[0]).toMatchObject({ id: "1", slug: "shop", entity_type: "business" });
  });

  it("defaults to type=business, limit=5 (and coerces a bad limit back to 5)", async () => {
    catalog.getRecentByType.mockResolvedValue([]);
    await recentGET(getReq("http://x/api/catalog/recent?limit=abc"));
    expect(catalog.getRecentByType).toHaveBeenCalledWith("business", 5);
  });
});

describe("GET /api/catalog/trending", () => {
  const card = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    name: `Card ${id}`,
    slug: `card-${id}`,
    entityType: "business",
    cityCode: "34",
    rating: 4.2,
    totalReviews: 9,
    photos: [{ url: `http://x/${id}.jpg`, primary: true }],
    ...over,
  });

  it("ranks via the RPC and hydrates cards in RPC score order", async () => {
    supabaseRpc.mockResolvedValue({
      data: [
        { listing_id: "b1", score: 30 },
        { listing_id: "b2", score: 20 },
        { listing_id: "b3", score: 10 },
      ],
      error: null,
    });
    // BatchGetItem does not preserve order — return shuffled.
    catalog.batchGetCards.mockResolvedValue([card("b3"), card("b1"), card("b2")]);

    const res = await trendingGET(getReq("http://x/api/catalog/trending?limit=3"));

    expect(supabaseRpc).toHaveBeenCalledWith("get_trending_listings", { p_limit: 3, p_days: 30 });
    expect(catalog.batchGetCards).toHaveBeenCalledWith(["b1", "b2", "b3"]);
    const body = await res.json();
    expect(body.map((r: { id: string }) => r.id)).toEqual(["b1", "b2", "b3"]);
    expect(body[0]).toMatchObject({ id: "b1", entity_type: "business", average_rating: 4.2, total_reviews: 9 });
    expect(catalog.getRecentByType).not.toHaveBeenCalled();
  });

  it("drops ranked ids the catalog cannot hydrate", async () => {
    supabaseRpc.mockResolvedValue({
      data: [
        { listing_id: "b1", score: 30 },
        { listing_id: "gone", score: 20 },
        { listing_id: "b2", score: 10 },
      ],
      error: null,
    });
    catalog.batchGetCards.mockResolvedValue([card("b1"), card("b2")]);

    const res = await trendingGET(getReq("http://x/api/catalog/trending?limit=3"));
    expect((await res.json()).map((r: { id: string }) => r.id)).toEqual(["b1", "b2"]);
    expect(catalog.getRecentByType).not.toHaveBeenCalled();
  });

  it("falls back to recent-with-reviews when the RPC returns empty", async () => {
    supabaseRpc.mockResolvedValue({ data: [], error: null });
    catalog.getRecentByType.mockResolvedValue([
      card("r1", { totalReviews: 5 }),
      card("r2", { totalReviews: 0 }), // dropped (no reviews)
      card("r3", { totalReviews: 12 }),
    ]);

    const res = await trendingGET(getReq("http://x/api/catalog/trending?limit=5"));
    expect(catalog.getRecentByType).toHaveBeenCalledWith("business", 15);
    expect(catalog.batchGetCards).not.toHaveBeenCalled();
    expect((await res.json()).map((r: { id: string }) => r.id)).toEqual(["r3", "r1"]);
  });

  it("falls back to cold-start when the RPC errors", async () => {
    supabaseRpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    catalog.getRecentByType.mockResolvedValue([card("r1", { totalReviews: 3 })]);

    const res = await trendingGET(getReq("http://x/api/catalog/trending?limit=5"));
    expect(catalog.getRecentByType).toHaveBeenCalledWith("business", 15);
    expect((await res.json()).map((r: { id: string }) => r.id)).toEqual(["r1"]);
  });

  it("falls back to cold-start when hydration throws", async () => {
    supabaseRpc.mockResolvedValue({ data: [{ listing_id: "b1", score: 9 }], error: null });
    catalog.batchGetCards.mockRejectedValue(new Error("ddb batch down"));
    catalog.getRecentByType.mockResolvedValue([card("r1", { totalReviews: 4 })]);

    const res = await trendingGET(getReq("http://x/api/catalog/trending?limit=5"));
    expect(catalog.getRecentByType).toHaveBeenCalledWith("business", 15);
    expect((await res.json()).map((r: { id: string }) => r.id)).toEqual(["r1"]);
  });

  it("degrades to [] when both the RPC and cold-start fail", async () => {
    supabaseRpc.mockRejectedValue(new Error("supabase down"));
    catalog.getRecentByType.mockRejectedValue(new Error("ddb down"));

    const res = await trendingGET(getReq("http://x/api/catalog/trending"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
  });
});

describe("GET /api/catalog/popular-brands", () => {
  it("passes raw brands through with the default limit 8", async () => {
    catalog.getPopularBrands.mockResolvedValue([{ id: "b1", name: "Acme", productCount: 12 }]);
    const res = await brandsGET();
    expect(catalog.getPopularBrands).toHaveBeenCalledWith(8);
    expect(await res.json()).toEqual([{ id: "b1", name: "Acme", productCount: 12 }]);
  });

  it("degrades to [] on error", async () => {
    catalog.getPopularBrands.mockRejectedValue(new Error("count storm"));
    expect(await (await brandsGET()).json()).toEqual([]);
  });
});

describe("GET /api/catalog/listing/[id]", () => {
  it("maps the catalog listing when found", async () => {
    catalog.getListing.mockResolvedValue({
      id: "l1", slug: "shop", name: "Shop", entityType: "business", status: "active",
      createdAt: "2026-01-01", categories: [{ slug: "kafe", primary: true }], photos: [{ url: "u", primary: true }],
    });
    const res = await listingGET(getReq("http://x"), { params: Promise.resolve({ id: "l1" }) });
    expect(catalog.getListing).toHaveBeenCalledWith("l1");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: "l1", slug: "shop", entity_type: "business", category_slug: "kafe", primary_photo_url: "u" });
  });

  it("returns 404 null when the listing is missing (not-found contract)", async () => {
    catalog.getListing.mockResolvedValue(null);
    const res = await listingGET(getReq("http://x"), { params: Promise.resolve({ id: "missing" }) });
    expect(res.status).toBe(404);
    expect(await res.json()).toBeNull();
  });

  it("returns 404 null on an upstream error (never leaks a 500)", async () => {
    catalog.getListing.mockRejectedValue(new Error("ddb down"));
    const res = await listingGET(getReq("http://x"), { params: Promise.resolve({ id: "l1" }) });
    expect(res.status).toBe(404);
    expect(await res.json()).toBeNull();
  });
});

describe("GET /api/catalog/batch", () => {
  it("returns id+name+entityType for the requested ids", async () => {
    catalog.batchGetCards.mockResolvedValue([
      { id: "a1", name: "Demirçe", slug: "demirce", entityType: "brand", rating: 0, totalReviews: 0 },
      { id: "b2", name: "Güç Holding", slug: "guc-holding", entityType: "brand", rating: 0, totalReviews: 0 },
    ]);
    const res = await batchGET(getReq("http://x/api/catalog/batch?ids=a1,b2"));
    expect(catalog.batchGetCards).toHaveBeenCalledWith(["a1", "b2"]);
    const body = await res.json();
    expect(body).toEqual([
      { id: "a1", name: "Demirçe", entityType: "brand" },
      { id: "b2", name: "Güç Holding", entityType: "brand" },
    ]);
    expect(res.status).toBe(200);
  });

  it("caps ids at 100 and deduplicates (only first 100 forwarded to batchGetCards)", async () => {
    catalog.batchGetCards.mockResolvedValue([]);
    // 101 comma-separated ids — route slices to 100
    const manyIds = Array.from({ length: 101 }, (_, i) => `id-${i}`).join(",");
    await batchGET(getReq(`http://x/api/catalog/batch?ids=${manyIds}`));
    const calledWith = catalog.batchGetCards.mock.calls[0][0] as string[];
    expect(calledWith.length).toBe(100);
  });

  it("returns [] when ids param is absent", async () => {
    const res = await batchGET(getReq("http://x/api/catalog/batch"));
    expect(catalog.batchGetCards).not.toHaveBeenCalled();
    expect(await res.json()).toEqual([]);
  });

  it("degrades to [] with status 200 when batchGetCards throws", async () => {
    catalog.batchGetCards.mockRejectedValue(new Error("ddb down"));
    const res = await batchGET(getReq("http://x/api/catalog/batch?ids=x1"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
  });
});
