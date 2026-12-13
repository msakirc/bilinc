import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mutable mock state shared with the hoisted vi.mock factories below.
const h = vi.hoisted(() => ({
  searchUrl: "https://proxy.test/search",
  fetchImpl: vi.fn(),
  signImpl: vi.fn(async () => ({ headers: { authorization: "sig" } })),
}));

// SEARCH_URL is read live on every callProxy() invocation, so expose it via a
// getter — flipping h.searchUrl between tests reconfigures the module with no
// re-import.
vi.mock("@/lib/aws/config", () => ({
  get AWS_REGION() {
    return "eu-central-1";
  },
  get SEARCH_URL() {
    return h.searchUrl;
  },
}));
vi.mock("@/lib/aws/credentials", () => ({
  cognitoUnauthCredentials: async () => ({ accessKeyId: "a", secretAccessKey: "b" }),
}));
vi.mock("@/lib/aws/fetchWithTimeout", () => ({ fetchWithTimeout: h.fetchImpl }));
vi.mock("@smithy/signature-v4", () => ({
  SignatureV4: class {
    sign = h.signImpl;
  },
}));
vi.mock("@aws-crypto/sha256-js", () => ({ Sha256: class {} }));

const { searchListings, searchNearby, searchSuggestions } = await import("@/lib/search/proxy");

const okWith = (results: unknown) => ({ ok: true, json: async () => ({ results }) });

beforeEach(() => {
  h.searchUrl = "https://proxy.test/search";
  h.fetchImpl.mockReset();
  h.signImpl.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("search proxy — happy path", () => {
  it("signs + POSTs the op and returns the raw results array", async () => {
    h.fetchImpl.mockResolvedValue(okWith([{ id: "1", name: "Acme" }]));

    const out = await searchListings("acme", { cityCode: "34" });

    expect(out).toEqual([{ id: "1", name: "Acme" }]);
    expect(h.signImpl).toHaveBeenCalledOnce();
    const [, init] = h.fetchImpl.mock.calls[0];
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toMatchObject({ op: "search", q: "acme", cityCode: "34" });
  });

  it("searchNearby sends op=nearby with the default 5km radius", async () => {
    h.fetchImpl.mockResolvedValue(okWith([]));
    await searchNearby(41.0, 29.0);
    const [, init] = h.fetchImpl.mock.calls[0];
    expect(JSON.parse(init.body)).toMatchObject({ op: "nearby", lat: 41.0, lng: 29.0, radiusKm: 5 });
  });

  it("searchSuggestions sends op=suggest", async () => {
    h.fetchImpl.mockResolvedValue(okWith([{ id: "1", name: "A", entityType: "business" }]));
    const out = await searchSuggestions("a");
    expect(out).toHaveLength(1);
    expect(JSON.parse(h.fetchImpl.mock.calls[0][1].body)).toMatchObject({ op: "suggest", q: "a" });
  });
});

describe("search proxy — graceful degradation to []", () => {
  it("short-circuits without calling fetch when SEARCH_URL is unset", async () => {
    h.searchUrl = "";
    const out = await searchListings("acme");
    expect(out).toEqual([]);
    expect(h.fetchImpl).not.toHaveBeenCalled();
  });

  it("returns [] on a non-2xx proxy response", async () => {
    h.fetchImpl.mockResolvedValue({ ok: false, status: 500, statusText: "err" });
    expect(await searchListings("acme")).toEqual([]);
  });

  it("returns [] when the fetch (or signing) throws — e.g. an AbortError", async () => {
    h.fetchImpl.mockRejectedValue(Object.assign(new Error("aborted"), { name: "AbortError" }));
    expect(await searchListings("acme")).toEqual([]);
  });

  it("returns [] when the payload has no results field", async () => {
    h.fetchImpl.mockResolvedValue({ ok: true, json: async () => ({}) });
    expect(await searchListings("acme")).toEqual([]);
  });
});
