// schema.org JSON-LD builders. Server-only (plain objects, no React). Consumed
// by the <JsonLd> component. All URLs are absolute (punycoded) via siteUrl().

import { siteUrl, SITE_NAME } from "./site";

const CONTEXT = "https://schema.org" as const;

// Turkish entity labels — generateMetadata/JSON-LD run server-side without the
// i18n t() helper, and TR is the canonical launch locale.
export const ENTITY_TR: Record<string, string> = {
  business: "İşletme",
  product: "Ürün",
  brand: "Marka",
};

/** Site-wide WebSite (with sitelinks search box) + Organization. Emitted in root layout. */
export function siteJsonLd() {
  return [
    {
      "@context": CONTEXT,
      "@type": "WebSite",
      name: SITE_NAME,
      url: siteUrl("/"),
      inLanguage: "tr-TR",
      potentialAction: {
        "@type": "SearchAction",
        target: {
          "@type": "EntryPoint",
          urlTemplate: `${siteUrl("/ara")}?q={search_term_string}`,
        },
        "query-input": "required name=search_term_string",
      },
    },
    {
      "@context": CONTEXT,
      "@type": "Organization",
      name: SITE_NAME,
      url: siteUrl("/"),
      logo: siteUrl("/logo.png"),
    },
  ];
}

/** BreadcrumbList from an ordered list of { name, path? } (last item usually has no link). */
export function breadcrumbJsonLd(items: Array<{ name: string; path?: string }>) {
  return {
    "@context": CONTEXT,
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: it.name,
      ...(it.path ? { item: siteUrl(it.path) } : {}),
    })),
  };
}

export interface ListingJsonLdInput {
  id: string;
  name: string;
  entityType: string; // business | product | brand
  path: string; // canonical path, e.g. /isletme/<id>
  image?: string;
  cityName?: string;
  averageRating?: number;
  reviewCount?: number;
  /** Product-only: barcode → schema.org gtin (enables product rich results). */
  gtin?: string;
  /** Product-only: manufacturer/brand name → schema.org brand. */
  brandName?: string;
  /** User reviews to nest under this node (schema.org `review`). Invalid ones dropped. */
  reviews?: ReviewJsonLdInput[];
}

export interface ReviewJsonLdInput {
  id: string;
  rating: number;
  content?: string;
  title?: string;
  /** Reviewer's display name (username). Falls back to a generic label. */
  authorName?: string;
  created_at?: string;
}

/** One schema.org Review in NESTED form — no `@context`/`itemReviewed`, because
 *  it lives inside a listing node's `review` array so the reviewed item is
 *  implicit. Returns null for an out-of-range rating (Google rejects a Review
 *  whose ratingValue falls outside worstRating..bestRating). UGC (author/body)
 *  is escaped downstream by serializeJsonLd before it hits the <script>. */
export function reviewJsonLd(r: ReviewJsonLdInput) {
  if (!(r.rating >= 1 && r.rating <= 5)) return null;
  const out: Record<string, unknown> = {
    "@type": "Review",
    author: { "@type": "Person", name: r.authorName ?? `${SITE_NAME} kullanıcısı` },
    reviewRating: {
      "@type": "Rating",
      ratingValue: r.rating,
      bestRating: 5,
      worstRating: 1,
    },
  };
  if (r.title) out.name = r.title;
  if (r.content) out.reviewBody = r.content;
  if (r.created_at) out.datePublished = r.created_at.slice(0, 10);
  return out;
}

/** Main-entity schema for a listing detail page. AggregateRating ONLY when there
 *  are real reviews (Google flags empty/zero aggregateRating). */
export function listingJsonLd(l: ListingJsonLdInput) {
  const type =
    l.entityType === "product" ? "Product" : l.entityType === "brand" ? "Brand" : "LocalBusiness";

  const base: Record<string, unknown> = {
    "@context": CONTEXT,
    "@type": type,
    name: l.name,
    url: siteUrl(l.path),
  };
  if (l.image) base.image = l.image;
  if (type === "Brand") base.logo = l.image;
  if (type === "Product") {
    // GTIN + brand unlock Google's product rich results. `gtin` is the modern
    // length-agnostic property (accepts GTIN-8/12/13/14); brand is a nested Brand.
    if (l.gtin) base.gtin = l.gtin;
    if (l.brandName) base.brand = { "@type": "Brand", name: l.brandName };
  }
  if (type === "LocalBusiness" && l.cityName) {
    base.address = {
      "@type": "PostalAddress",
      addressLocality: l.cityName,
      addressCountry: "TR",
    };
  }
  if ((l.reviewCount ?? 0) > 0) {
    base.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: Number((l.averageRating ?? 0).toFixed(1)),
      reviewCount: l.reviewCount,
      bestRating: 5,
      worstRating: 1,
    };
  }
  // Nested individual reviews (the ones rendered in the page body). Drop any
  // with an invalid rating; omit the property entirely if none survive so we
  // never emit an empty `review: []` (invalid/pointless markup).
  if (l.reviews?.length) {
    const reviews = l.reviews
      .map(reviewJsonLd)
      .filter((r): r is NonNullable<typeof r> => r !== null);
    if (reviews.length) base.review = reviews;
  }
  return base;
}

/** CollectionPage for a category route. */
export function collectionPageJsonLd(name: string, path: string) {
  return {
    "@context": CONTEXT,
    "@type": "CollectionPage",
    name,
    url: siteUrl(path),
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: siteUrl("/") },
  };
}

// --- ClaimReview (fact-check rich results) ----------------------------------
// Bilinç's premise is verified facts above reviews; a settled fact IS a checked
// claim, so each one maps to schema.org ClaimReview (Google "Fact Check" rich
// result). Only facts with a verdict get emitted — a pending fact has no
// reviewRating and would be invalid markup. Verdict → truthfulness rating of
// the CLAIM (bestRating=true): verified statement = confirmed true (5),
// disputed = contested (2). The publisher (author) is always Bilinç; the
// claim's origin (itemReviewed.author + appearance) is the ministry source when
// present, else the reporting community member.
const CLAIM_VERDICT: Record<string, { value: number; tr: string }> = {
  verified: { value: 5, tr: "Doğrulandı" },
  disputed: { value: 2, tr: "Tartışmalı" },
};

export interface FactClaimInput {
  id: string;
  statement: string;
  verification_status: string;
  created_at?: string;
  source?: { source: string; source_url: string | null } | null;
  /** Reporting user's name, used as the claim author for community facts. */
  reporterName?: string;
}

/** ClaimReview for one settled fact, or null if the fact has no verdict. */
export function claimReviewJsonLd(f: FactClaimInput, listingPath: string) {
  const verdict = CLAIM_VERDICT[f.verification_status];
  if (!verdict) return null;

  const fromSource = !!f.source?.source;
  const claimant = f.source?.source ?? f.reporterName ?? `${SITE_NAME} topluluğu`;
  const itemReviewed: Record<string, unknown> = {
    "@type": "Claim",
    name: f.statement,
    // Ministry = an Organization; a community reporter = a Person.
    author: { "@type": fromSource ? "Organization" : "Person", name: claimant },
  };
  if (f.source?.source_url) {
    itemReviewed.appearance = { "@type": "CreativeWork", url: f.source.source_url };
  }

  return {
    "@context": CONTEXT,
    "@type": "ClaimReview",
    url: siteUrl(`${listingPath}#fact-${f.id}`),
    claimReviewed: f.statement,
    ...(f.created_at ? { datePublished: f.created_at.slice(0, 10) } : {}),
    author: { "@type": "Organization", name: SITE_NAME, url: siteUrl("/") },
    itemReviewed,
    reviewRating: {
      "@type": "Rating",
      ratingValue: verdict.value,
      bestRating: 5,
      worstRating: 1,
      alternateName: verdict.tr,
    },
  };
}

/** Map a listing's facts to ClaimReview objects, dropping unsettled facts. */
export function listingClaimReviews(facts: FactClaimInput[], listingPath: string) {
  return facts
    .map((f) => claimReviewJsonLd(f, listingPath))
    .filter((c): c is NonNullable<typeof c> => c !== null);
}
