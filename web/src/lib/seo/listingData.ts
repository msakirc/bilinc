import { cache } from "react";
import * as catalog from "@/lib/catalog/dynamodb";
import { collectAncestors } from "@/lib/catalog/ancestors";
import { listingFromCatalog } from "@/lib/catalog/mappers";
import { createAnonClient } from "@/lib/supabase/anon";
import { FACT_RESPONSE_EMBED, REVIEW_RESPONSE_EMBED, flattenOwnerResponse, flattenFactSource } from "@/lib/database";
import { PUBLIC_FACT_STATUSES } from "@/lib/types";
import type { Fact, Listing, ListingPhoto, ListingStats, Review } from "@/lib/types";

export interface ListingSeo {
  listing: Listing;
  stats: ListingStats | null;
  /** facts > 0 OR reviews > 0 — the indexability gate (see isletme/[id]/page.tsx). */
  hasContent: boolean;
  categoryName?: string;
  cityName?: string;
  /** City slug — drives the internal link from the listing to its /sehir hub. */
  citySlug?: string;
  /** Product-only: barcode + brand for Product rich-result JSON-LD. */
  gtin?: string;
  brandName?: string;
}

type Sb = ReturnType<typeof createAnonClient>;

async function lookupName(
  supabase: Sb,
  table: "categories" | "cities",
  column: "slug" | "code",
  value: string,
): Promise<string | undefined> {
  try {
    const { data } = await supabase.from(table).select("name").eq(column, value).maybeSingle();
    return (data?.name as string | undefined) ?? undefined;
  } catch {
    return undefined;
  }
}

// City needs both name (display) and slug (the /sehir/<slug> internal link).
async function lookupCity(
  supabase: Sb,
  code: string,
): Promise<{ name?: string; slug?: string }> {
  try {
    const { data } = await supabase.from("cities").select("name, slug").eq("code", code).maybeSingle();
    return { name: data?.name as string | undefined, slug: data?.slug as string | undefined };
  } catch {
    return {};
  }
}

// `cache()` dedupes within a single request: generateMetadata and the page
// component both call getListingSeo(id) but the catalog/Supabase fetches run
// once. Returns null when the listing is missing (drives the soft-404 path).
//
// Cost discipline: city/category name lookups are skipped for "thin" listings
// (0 facts AND 0 reviews) — those pages are noindex, so the richer description
// would never surface. Keeps the per-request fan-out at 1 DynamoDB + 1 RPC for
// the long tail of empty OSM listings.
export const getListingSeo = cache(async (id: string): Promise<ListingSeo | null> => {
  const raw = await catalog.getListing(id).catch(() => null);
  if (!raw) return null;

  const listing = listingFromCatalog(raw);
  const supabase = createAnonClient();

  let stats: ListingStats | null = null;
  try {
    const { data } = await supabase.rpc("get_listing_stats", { p_listing_id: id });
    stats = (data?.[0] as ListingStats | undefined) ?? null;
  } catch {
    stats = null;
  }

  const hasContent = (stats?.total_facts ?? 0) > 0 || (stats?.total_reviews ?? 0) > 0;

  let categoryName: string | undefined;
  let cityName: string | undefined;
  let citySlug: string | undefined;
  if (hasContent) {
    const slug = listing.category_slug;
    const [catName, city] = await Promise.all([
      slug ? lookupName(supabase, "categories", "slug", slug) : Promise.resolve(undefined),
      raw.cityCode
        ? lookupCity(supabase, raw.cityCode)
        : Promise.resolve({} as { name?: string; slug?: string }),
    ]);
    categoryName = catName;
    cityName = city.name;
    citySlug = city.slug;
  }

  return {
    listing,
    stats,
    hasContent,
    categoryName,
    cityName,
    citySlug,
    // Product provenance for Product rich results (undefined for non-products).
    gtin: raw.productData?.barcode,
    brandName: raw.productData?.brand,
  };
});

// Server-side storefront photos for the listing hero. NEW read: nothing rendered
// `listing_photos` before this — the app showed only the DynamoDB serving
// primary_photo_url (OFF/Commons catalog import). This surfaces Layer-A
// (Panoramax hotlinks) + Layer-B (user/owner R2 uploads) rows. The `status`
// filter is defensive — the RLS SELECT gate (listing_photo_moderation.sql) is the
// real gate, so anon only ever sees active rows anyway. is_primary first, then
// newest. Errors degrade to [] so the hero falls back to the serving url.
export const getListingPhotos = cache(async (id: string): Promise<ListingPhoto[]> => {
  try {
    const supabase = createAnonClient();
    const { data } = await supabase
      .from("listing_photos")
      .select("id, listing_id, url, source, attribution, is_primary, status")
      .eq("listing_id", id)
      .eq("status", "active")
      .order("is_primary", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(20);
    return (data as ListingPhoto[]) ?? [];
  } catch {
    return [];
  }
});

export interface ListingContent {
  facts: Fact[];
  reviews: Review[];
  // Ancestor (company/holding) facts cascaded onto this page, tier-annotated.
  // DISPLAY ONLY — deliberately excluded from JSON-LD/ClaimReview (own-facts scope,
  // owner decision 2026-07-20) to avoid structured-data mis-attribution.
  ancestorFacts: Fact[];
  // Company/holding nodes only: direct children via GSI4 reverse index.
  subsidiaries?: import("@/lib/catalog/dynamodb").CatalogListingCard[];
  // Ownership ancestor chain (nearest-first). Set for ANY node that has ancestors
  // (product, brand, business, company, holding alike) — not just company/holding.
  // Used by page.tsx to build the breadcrumb OwnershipLadder above the hero.
  // `subsidiaries` (children) is company/holding-only; `parents` (ancestors) is universal.
  parents?: import("@/lib/catalog/ancestors").Ancestor[];
  // Tier inputs for the current node (used to build the ownership ladder in page.tsx).
  orgKind?: string;
  entityType?: string;
}

// Server-side facts + reviews so the listing page ships them in the INITIAL
// HTML (was client-only fetch → slow second-pass crawl + LCP pop-in). Same
// queries/limits/visibility gate as DatabaseService.getListing{Facts,Reviews},
// run with the cookieless anon client + RLS. Errors degrade to empty arrays so
// the page still renders. getListing is cache()-wrapped in dynamodb.ts, so
// getListingSeo + getListingContent + the ancestor walk share one GetItem per id
// within a request.
//
// Ownership ancestor walk (DynamoDB, server-only): cascades facts from parent
// company/holding nodes into `ancestorFacts` (tier-annotated, display-only).
// `facts` remains self-only — the JSON-LD/ClaimReview in page.tsx uses
// `content.facts` exclusively (owner decision 2026-07-20, avoids mis-attribution).
export const getListingContent = cache(async (id: string): Promise<ListingContent> => {
  try {
    const supabase = createAnonClient();

    // Ownership ancestor walk (DynamoDB, server-only). Bounded + cycle-guarded.
    // Failure degrades to no cascade — the page still renders own facts/reviews.
    const raw = await catalog.getListing(id).catch(() => null);
    const ancestors = raw ? await collectAncestors(raw, catalog.getListing).catch(() => []) : [];
    const ancestorIds = ancestors.map((a) => a.listingId);
    const byId = new Map(ancestors.map((a) => [a.listingId, a]));

    // Company/holding pages: fetch direct children (subsidiaries) via GSI4.
    // GSI4-parent uses an INCLUDE projection that does NOT carry orgKind or
    // entityType, so the cards from getBrandProducts can't drive the tier chip.
    // Batch-fetch the full L# META items to get accurate orgKind+entityType.
    const isOrgNode = raw?.orgKind === "company" || raw?.orgKind === "holding";
    const subsidiariesPromise = isOrgNode
      ? catalog.getBrandProducts(id, 50)
          .then((cards) => {
            if (cards.length === 0) return [] as catalog.CatalogListingCard[];
            const orderedIds = cards.map((c) => c.id);
            return catalog.batchGetCards(orderedIds).then((full) => {
              // Restore input order (BatchGetItem reorders results).
              const byId = new Map(full.map((c) => [c.id, c]));
              return orderedIds.flatMap((cid) => {
                const card = byId.get(cid);
                return card ? [card] : [];
              });
            });
          })
          .catch(() => [])
      : Promise.resolve([] as catalog.CatalogListingCard[]);

    const [factsRes, reviewsRes, ancestorFactsRes, subsidiaries] = await Promise.all([
      supabase
        .from("facts")
        .select(
          `*, user:users!facts_user_id_fkey(username, reputation_score, credibility_level), fact_sources(source, source_url), ${FACT_RESPONSE_EMBED}`,
        )
        .eq("listing_id", id)
        .eq("is_flagged", false)
        .in("verification_status", PUBLIC_FACT_STATUSES)
        .order("created_at", { ascending: false })
        .limit(20),
      supabase
        // review_photos embed is RLS-gated to status='active' for the anon client
        // (review_photos_select_active), so only approved photos ever reach the page.
        .from("reviews")
        .select(`*, user:users!reviews_user_id_fkey(username, reputation_score, credibility_level), review_photos(id, url), ${REVIEW_RESPONSE_EMBED}`)
        .eq("listing_id", id) // REVIEWS: self only — never traverse the graph
        .eq("is_flagged", false)
        .order("created_at", { ascending: false })
        .limit(20),
      ancestorIds.length
        ? supabase
            .from("facts")
            .select(
              `*, user:users!facts_user_id_fkey(username, reputation_score, credibility_level), fact_sources(source, source_url), ${FACT_RESPONSE_EMBED}`,
            )
            .in("listing_id", ancestorIds)
            .eq("is_flagged", false)
            .in("verification_status", PUBLIC_FACT_STATUSES)
            .order("created_at", { ascending: false })
            .limit(20)
        : Promise.resolve({ data: [] as unknown[] }),
      subsidiariesPromise,
    ]);

    return {
      facts: ((factsRes.data as unknown[]) ?? []).map(flattenFactSource).map(flattenOwnerResponse) as Fact[],
      reviews: ((reviewsRes.data as unknown[]) ?? []).map(flattenOwnerResponse) as Review[],
      ancestorFacts: ((ancestorFactsRes.data as unknown[]) ?? [])
        .map(flattenFactSource)
        .map(flattenOwnerResponse)
        .map((f: unknown) => {
          const row = f as Fact;
          const a = byId.get(row.listing_id);
          return { ...row, sourceTier: a?.orgKind, sourceName: a?.name };
        }) as Fact[],
      // Tier inputs for the current node's ownership ladder (page.tsx).
      orgKind: raw?.orgKind,
      entityType: raw?.entityType,
      // Ownership ladder: expose the ancestor chain for ALL node types
      // (product/brand/business show the breadcrumb too, not just company/holding).
      parents: ancestors,
      // Subsidiary roster is org-nodes only (company/holding have children).
      ...(isOrgNode && {
        subsidiaries,
      }),
    };
  } catch {
    return { facts: [], reviews: [], ancestorFacts: [] };
  }
});
