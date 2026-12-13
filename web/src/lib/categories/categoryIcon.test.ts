import { describe, it, expect } from "vitest";
import { resolveCategoryBucket, categoryBucketLabelKey } from "./categoryIcon";

describe("resolveCategoryBucket", () => {
  // Real Overture slug tokens observed in the live catalog.
  const cases: [string, string][] = [
    ["ov-hotel-caglipinar-koyu-efc651", "lodging"],
    ["ov-accommodation-x", "lodging"],
    ["ov-fastfoodrestaurant-x", "food"],
    ["ov-steakhouse-x", "food"],
    ["ov-bakery-x", "food"],
    ["ov-cheeseshop-x", "food"], // cheese (food) wins over shop
    ["ov-speakeasy-x", "food"],
    ["ov-electronics-yeltek-x", "shop"],
    ["ov-conveniencestore-x", "shop"],
    ["ov-shoppingcenter-x", "shop"],
    ["ov-collegeuniversity-x", "education"],
    ["ov-conventsandmonasteries-x", "worship"],
    ["ov-gasstation-x", "fuel"],
    ["ov-mountain-x", "nature"],
    ["ov-fountain-x", "nature"],
    ["ov-park-x", "nature"], // not "parking" (fuel)
    ["ov-publicplaza-x", "nature"], // "public" is not a civic keyword
    ["ov-publicandgovernmentassociation-x", "civic"],
    ["ov-nongovernmentalassociation-x", "civic"],
    ["ov-policedepartment-x", "civic"], // "department" must NOT match culture
    ["ov-townhall-x", "civic"],
    ["ov-storagefacility-x", "realestate"],
    ["ov-realestate-x", "realestate"],
    ["ov-culturalcenter-x", "culture"],
    ["ov-attractionsandactivities-x", "culture"],
    ["ov-eventplanning-x", "culture"],
  ];

  it.each(cases)("%s -> %s", (slug, bucket) => {
    expect(resolveCategoryBucket(slug)).toBe(bucket);
  });

  it("falls back to entity type when no keyword matches", () => {
    expect(resolveCategoryBucket(undefined, "product")).toBe("product");
    expect(resolveCategoryBucket(undefined, "brand")).toBe("brand");
    expect(resolveCategoryBucket(undefined, "business")).toBe("business");
    expect(resolveCategoryBucket(undefined, undefined)).toBe("generic");
  });

  // The live search index returns no category, so the icon is resolved from the
  // (Turkish, diacritic'd) display name. These must fold + match.
  const trNames: [string, string][] = [
    ["Kaymakamlık", "civic"],
    ["Bozyaka Kaymakamlık", "civic"],
    ["Kaymakamlık Binası", "civic"],
    ["Kaymakamlık Parkı", "nature"], // park beats the office it's named after
    ["Belediye Başkanlığı", "civic"],
    ["Atatürk İlkokulu", "education"],
    ["Devlet Hastanesi", "health"],
    ["Merkez Camii", "worship"],
    ["Cumhuriyet Meydanı", "nature"],
    ["Sepetçi Market", "shop"],
    ["Güven Bankası", "finance"],
    ["Şehir Müzesi", "culture"],
    ["Lezzet Lokantası", "food"],
    ["Grand Otel", "lodging"],
    ["Kabuk Petrol", "fuel"],
  ];

  it.each(trNames)("name %s -> %s", (name, bucket) => {
    expect(resolveCategoryBucket(name)).toBe(bucket);
  });

  it("does not false-match on an opaque uuid slug", () => {
    // A nearby card's slug is the uuid id — must not accidentally hit a keyword.
    expect(resolveCategoryBucket("ff8458be-4068-45d6-b703-eafa061d51a4", "business")).toBe("business");
  });
});

describe("categoryBucketLabelKey", () => {
  it("returns a common: key for named buckets (resolved from TR name)", () => {
    expect(categoryBucketLabelKey("Bozyaka Kaymakamlık")).toBe("common:categoryBucket.civic");
    expect(categoryBucketLabelKey("Lezzet Lokantası")).toBe("common:categoryBucket.food");
  });

  it("returns null for entity-type fallbacks (no label beyond the badge)", () => {
    // A plain business/product/brand/generic must not echo the entity badge.
    expect(categoryBucketLabelKey(undefined, "business")).toBeNull();
    expect(categoryBucketLabelKey(undefined, "product")).toBeNull();
    expect(categoryBucketLabelKey("ff8458be-4068-45d6-b703-eafa061d51a4", "business")).toBeNull();
  });
});
