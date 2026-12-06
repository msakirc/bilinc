import { describe, it, expect } from "vitest";
import { pickHeroPhoto, heroView } from "./listingPhotos";
import type { ListingPhoto } from "./types";

const photo = (over: Partial<ListingPhoto> = {}): ListingPhoto => ({
  id: "p1",
  listing_id: "l1",
  url: "https://cdn.example/p1.jpg",
  source: "panoramax",
  attribution: "Ali Veli, CC BY-SA 4.0 — Panoramax (https://p.x/1)",
  is_primary: false,
  status: "active",
  ...over,
});

describe("pickHeroPhoto", () => {
  it("returns null when there are no photos and no fallback", () => {
    expect(pickHeroPhoto([], undefined)).toBeNull();
  });

  it("uses the DynamoDB serving fallback url (no attribution, no id) when no rows", () => {
    expect(pickHeroPhoto([], "https://serving/x.jpg")).toEqual({
      id: null,
      url: "https://serving/x.jpg",
      attribution: null,
    });
  });

  it("prefers a listing_photos row over the serving fallback and exposes its id", () => {
    const r = pickHeroPhoto([photo({ id: "row-1", url: "https://cdn/a.jpg" })], "https://serving/x.jpg");
    expect(r!.url).toBe("https://cdn/a.jpg");
    expect(r!.id).toBe("row-1");
  });

  it("picks the is_primary row over the first row", () => {
    const r = pickHeroPhoto(
      [photo({ id: "a", url: "https://cdn/a.jpg" }), photo({ id: "b", url: "https://cdn/b.jpg", is_primary: true })],
      undefined,
    );
    expect(r!.url).toBe("https://cdn/b.jpg");
  });

  it("falls back to the first row when none is primary", () => {
    const r = pickHeroPhoto(
      [photo({ id: "a", url: "https://cdn/a.jpg" }), photo({ id: "b", url: "https://cdn/b.jpg" })],
      undefined,
    );
    expect(r!.url).toBe("https://cdn/a.jpg");
  });

  it("carries the row's attribution through", () => {
    const r = pickHeroPhoto([photo()], undefined);
    expect(r!.attribution).toBe("Ali Veli, CC BY-SA 4.0 — Panoramax (https://p.x/1)");
  });

  it("passes null attribution through for user/owner photos", () => {
    const r = pickHeroPhoto([photo({ source: "user", attribution: null })], undefined);
    expect(r!.attribution).toBeNull();
  });
});

describe("heroView", () => {
  const rowHero = { id: "row-1", url: "https://cdn/row.jpg", attribution: "geovelo, CC-BY-SA 4.0 — Panoramax (https://p.x/1)" };

  it("before fallback: exposes the row url, attribution and report id", () => {
    const v = heroView(rowHero, "https://serving/x.jpg", false);
    expect(v.url).toBe("https://cdn/row.jpg");
    expect(v.attribution).toBe(rowHero.attribution);
    expect(v.reportId).toBe("row-1");
    expect(v.canFallback).toBe(true);
  });

  it("after fallback: swaps to the serving url and DROPS attribution + report id (serving is not a row)", () => {
    const v = heroView(rowHero, "https://serving/x.jpg", true);
    expect(v.url).toBe("https://serving/x.jpg");
    expect(v.attribution).toBeNull();
    expect(v.reportId).toBeNull();
    expect(v.canFallback).toBe(false);
  });

  it("cannot fall back when the serving url equals the row url", () => {
    expect(heroView({ ...rowHero, url: "https://same/x.jpg" }, "https://same/x.jpg", false).canFallback).toBe(false);
  });

  it("cannot fall back when there is no serving url", () => {
    expect(heroView(rowHero, undefined, false).canFallback).toBe(false);
  });

  it("cannot fall back for a serving-only hero (no row id)", () => {
    const v = heroView({ id: null, url: "https://serving/x.jpg", attribution: null }, "https://serving/x.jpg", false);
    expect(v.canFallback).toBe(false);
    expect(v.reportId).toBeNull();
  });

  it("returns an undefined url for a null hero", () => {
    expect(heroView(null, undefined, false).url).toBeUndefined();
  });
});
