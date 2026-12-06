import { describe, it, expect } from "vitest";
import {
  claimReviewJsonLd,
  listingClaimReviews,
  listingJsonLd,
  reviewJsonLd,
  type FactClaimInput,
  type ReviewJsonLdInput,
} from "./jsonld";

const fact = (over: Partial<FactClaimInput> = {}): FactClaimInput => ({
  id: "f1",
  statement: "X markalı zeytinyağında tağşiş tespit edildi.",
  verification_status: "verified",
  created_at: "2026-06-01T10:30:00.000Z",
  ...over,
});

describe("claimReviewJsonLd", () => {
  it("emits a valid ClaimReview for a verified fact", () => {
    const c = claimReviewJsonLd(fact(), "/isletme/abc")!;
    expect(c["@type"]).toBe("ClaimReview");
    // Surfaces on the listing page via a per-fact anchor.
    expect(c.url).toBe("https://xn--bilin-2ra.net/isletme/abc#fact-f1");
    expect(c.claimReviewed).toBe(fact().statement);
    expect(c.datePublished).toBe("2026-06-01");
    expect(c.author).toMatchObject({ "@type": "Organization", name: "Bilinç" });
    expect(c.reviewRating).toMatchObject({
      ratingValue: 5,
      bestRating: 5,
      worstRating: 1,
      alternateName: "Doğrulandı",
    });
  });

  it("rates a disputed fact as contested", () => {
    const c = claimReviewJsonLd(fact({ verification_status: "disputed" }), "/isletme/abc")!;
    expect(c.reviewRating).toMatchObject({ ratingValue: 2, alternateName: "Tartışmalı" });
  });

  it("returns null for facts without a verdict", () => {
    for (const s of ["pending", "needs_review", "retracted"]) {
      expect(claimReviewJsonLd(fact({ verification_status: s }), "/isletme/abc")).toBeNull();
    }
  });

  it("attributes a ministry-sourced claim to the ministry, with the source link", () => {
    const c = claimReviewJsonLd(
      fact({ source: { source: "Tarım ve Orman Bakanlığı", source_url: "https://ggm.gov.tr/x" } }),
      "/isletme/abc",
    )!;
    expect(c.itemReviewed).toMatchObject({
      "@type": "Claim",
      author: { "@type": "Organization", name: "Tarım ve Orman Bakanlığı" },
      appearance: { "@type": "CreativeWork", url: "https://ggm.gov.tr/x" },
    });
  });

  it("attributes a community fact to the reporting person, no appearance", () => {
    const c = claimReviewJsonLd(fact({ reporterName: "ayse" }), "/isletme/abc")!;
    expect(c.itemReviewed).toMatchObject({
      "@type": "Claim",
      author: { "@type": "Person", name: "ayse" },
    });
    expect((c.itemReviewed as Record<string, unknown>).appearance).toBeUndefined();
  });
});

describe("listingJsonLd Product enrichment", () => {
  const product = (over = {}) => ({
    id: "p1",
    name: "Zeytinyağı 1L",
    entityType: "product",
    path: "/isletme/p1",
    ...over,
  });

  it("emits gtin + brand for a product (rich-result eligibility)", () => {
    const j = listingJsonLd(product({ gtin: "8690000000001", brandName: "Marka X" }));
    expect(j["@type"]).toBe("Product");
    expect(j.gtin).toBe("8690000000001");
    expect(j.brand).toMatchObject({ "@type": "Brand", name: "Marka X" });
  });

  it("omits gtin/brand when absent, and never adds them to a business", () => {
    const p = listingJsonLd(product());
    expect(p.gtin).toBeUndefined();
    expect(p.brand).toBeUndefined();
    const biz = listingJsonLd({
      id: "b1",
      name: "Kafe",
      entityType: "business",
      path: "/isletme/b1",
      gtin: "8690000000001",
      brandName: "Marka X",
    });
    expect(biz["@type"]).toBe("LocalBusiness");
    expect(biz.gtin).toBeUndefined();
    expect(biz.brand).toBeUndefined();
  });
});

describe("reviewJsonLd", () => {
  const review = (over: Partial<ReviewJsonLdInput> = {}): ReviewJsonLdInput => ({
    id: "r1",
    rating: 5,
    content: "Harika bir yer, tavsiye ederim.",
    title: "Çok memnun kaldım",
    authorName: "mehmet",
    created_at: "2026-05-15T08:00:00.000Z",
    ...over,
  });

  it("emits a nested Review (no @context/itemReviewed — implied by parent node)", () => {
    const r = reviewJsonLd(review())!;
    expect(r["@type"]).toBe("Review");
    expect(r["@context"]).toBeUndefined();
    expect(r.itemReviewed).toBeUndefined();
    expect(r.author).toMatchObject({ "@type": "Person", name: "mehmet" });
    expect(r.reviewRating).toMatchObject({
      "@type": "Rating",
      ratingValue: 5,
      bestRating: 5,
      worstRating: 1,
    });
    expect(r.name).toBe("Çok memnun kaldım");
    expect(r.reviewBody).toBe("Harika bir yer, tavsiye ederim.");
    expect(r.datePublished).toBe("2026-05-15");
  });

  it("falls back to a generic author name when the reviewer is anonymous", () => {
    const r = reviewJsonLd(review({ authorName: undefined }))!;
    expect(r.author).toMatchObject({ "@type": "Person", name: "Bilinç kullanıcısı" });
  });

  it("omits optional fields (name/reviewBody/datePublished) when absent", () => {
    const r = reviewJsonLd(review({ title: undefined, content: undefined, created_at: undefined }))!;
    expect(r.name).toBeUndefined();
    expect(r.reviewBody).toBeUndefined();
    expect(r.datePublished).toBeUndefined();
    // rating is mandatory and still present
    expect(r.reviewRating).toMatchObject({ ratingValue: 5 });
  });

  it("returns null for an out-of-range rating (invalid markup)", () => {
    for (const bad of [0, 6, -1, NaN]) {
      expect(reviewJsonLd(review({ rating: bad }))).toBeNull();
    }
  });
});

describe("listingJsonLd review attachment", () => {
  const rev = (over: Partial<ReviewJsonLdInput> = {}): ReviewJsonLdInput => ({
    id: "r1",
    rating: 4,
    content: "İyiydi.",
    authorName: "ayse",
    created_at: "2026-05-01T00:00:00.000Z",
    ...over,
  });

  it("attaches valid reviews as a `review` array on the listing node", () => {
    const j = listingJsonLd({
      id: "b1",
      name: "Kafe",
      entityType: "business",
      path: "/isletme/b1",
      reviews: [rev(), rev({ id: "r2", rating: 2 })],
    });
    expect(Array.isArray(j.review)).toBe(true);
    expect((j.review as unknown[]).length).toBe(2);
    expect((j.review as Record<string, unknown>[])[0]).toMatchObject({ "@type": "Review" });
  });

  it("drops invalid reviews and omits `review` entirely when none survive", () => {
    const j = listingJsonLd({
      id: "b1",
      name: "Kafe",
      entityType: "business",
      path: "/isletme/b1",
      reviews: [rev({ rating: 0 }), rev({ id: "r2", rating: 99 })],
    });
    expect(j.review).toBeUndefined();
  });

  it("omits `review` when no reviews are passed", () => {
    const j = listingJsonLd({ id: "b1", name: "Kafe", entityType: "business", path: "/isletme/b1" });
    expect(j.review).toBeUndefined();
  });
});

describe("listingClaimReviews", () => {
  it("keeps only settled facts", () => {
    const out = listingClaimReviews(
      [
        fact({ id: "a", verification_status: "verified" }),
        fact({ id: "b", verification_status: "pending" }),
        fact({ id: "c", verification_status: "disputed" }),
      ],
      "/isletme/abc",
    );
    expect(out.map((c) => c.url)).toEqual([
      "https://xn--bilin-2ra.net/isletme/abc#fact-a",
      "https://xn--bilin-2ra.net/isletme/abc#fact-c",
    ]);
  });
});
