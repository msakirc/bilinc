import type { Metadata } from "next";
import { getListingSeo, getListingContent, getListingPhotos } from "@/lib/seo/listingData";
import {
  ENTITY_TR,
  listingJsonLd,
  breadcrumbJsonLd,
  listingClaimReviews,
} from "@/lib/seo/jsonld";
import { JsonLd } from "@/components/seo/JsonLd";
import BusinessDetailClient from "./BusinessDetailClient";
import { CompanyRoster } from "@/components/listing/CompanyRoster";
import { OwnershipLadder } from "@/components/ownership/OwnershipLadder";
import { tierOf } from "@/lib/ownership/tier";
import type { LadderNode } from "@/components/ownership/OwnershipLadder";

// Server segment: SEO metadata + JSON-LD resolved from the catalog (DynamoDB) +
// Supabase stats before render; interactive UI is the client child. The fetch
// is request-cached (getListingSeo), so metadata + JSON-LD share one load.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const data = await getListingSeo(id);
  if (!data) {
    // Missing listing → don't index a soft-404 generic page.
    return { title: "İşletme bulunamadı", robots: { index: false } };
  }

  const { listing, stats, hasContent, categoryName, cityName } = data;
  const entityTR = ENTITY_TR[listing.entity_type] ?? listing.entity_type;
  const rating = stats?.average_rating ?? listing.average_rating ?? 0;
  const reviews = stats?.total_reviews ?? listing.total_reviews ?? 0;
  const ratingPart = reviews > 0 ? `, ${rating.toFixed(1)}/5 puan` : "";
  const place = cityName ? `, ${cityName}` : "";
  const catPart = categoryName ? ` · ${categoryName}` : "";
  const description = `${listing.name}${place} — ${entityTR}${catPart}. ${reviews} değerlendirme${ratingPart}. Bilinç'te doğrulanmış bilgileri ve incelemeleri keşfedin.`;
  const image = listing.primary_photo_url;
  const canonical = `/isletme/${id}`;

  return {
    title: listing.name,
    description,
    // INDEXABILITY GATE: only index listings that carry a fact or a review.
    // The catalog has ~1.7M OSM listings, most with no UGC — indexing them all
    // = millions of near-duplicate thin pages (crawl-budget waste + sitewide
    // quality drag). Pages stay live for users; they flip to indexable the
    // moment they gain a fact/review.
    robots: { index: hasContent, follow: true },
    alternates: { canonical },
    openGraph: {
      type: "website",
      url: canonical,
      title: listing.name,
      description,
      ...(image ? { images: [{ url: image, alt: listing.name }] } : {}),
    },
    ...(image
      ? { twitter: { card: "summary_large_image", title: listing.name, description, images: [image] } }
      : {}),
  };
}

export default async function BusinessDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  // Request-cached reads: SEO/listing meta + the UGC (facts/reviews) + the
  // storefront photos. All server-fetched so they land in the initial HTML
  // (faster LCP, robust crawl) AND feed the ClaimReview/JSON-LD below.
  const [data, content, photos] = await Promise.all([
    getListingSeo(id),
    getListingContent(id),
    getListingPhotos(id),
  ]);
  const path = `/isletme/${id}`;

  const jsonLd = data
    ? [
        listingJsonLd({
          id,
          name: data.listing.name,
          entityType: data.listing.entity_type,
          path,
          image: data.listing.primary_photo_url,
          cityName: data.cityName,
          averageRating: data.stats?.average_rating ?? data.listing.average_rating,
          reviewCount: data.stats?.total_reviews ?? 0,
          gtin: data.gtin,
          brandName: data.brandName,
          // Individual Review schema for the reviews rendered in the page body
          // (server-fetched → visible → no cloaking risk).
          reviews: content.reviews.map((r) => ({
            id: r.id,
            rating: r.rating,
            content: r.content,
            title: r.title,
            authorName: r.user?.username,
            created_at: r.created_at,
          })),
        }),
        breadcrumbJsonLd([
          { name: "Ana Sayfa", path: "/" },
          ...(data.categoryName && data.listing.category_slug
            ? [{ name: data.categoryName, path: `/kategori/${data.listing.category_slug}` }]
            : []),
          { name: data.listing.name, path },
        ]),
        // ClaimReview per settled fact — Google "Fact Check" rich result, the
        // most on-brand SERP lever for a verified-facts platform.
        ...listingClaimReviews(
          content.facts.map((f) => ({
            id: f.id,
            statement: f.statement,
            verification_status: f.verification_status,
            created_at: f.created_at,
            source: f.source,
            reporterName: f.user?.username,
          })),
          path,
        ),
      ]
    : null;

  // Enrich the seeded listing with the city/category names resolved server-side
  // (the catalog mapper leaves them undefined) so the SSR hero shows them too.
  const initialListing = data
    ? { ...data.listing, city_name: data.cityName, category_name: data.categoryName, city_slug: data.citySlug }
    : null;

  // Build the ownership ladder: ancestors (top→down, so reverse nearest-first)
  // then the current node. Only render when there are actual ancestors — a sole
  // self-node would produce a pointless single chip.
  const parents = content.parents ?? [];
  const ladderNodes: LadderNode[] = parents.length > 0
    ? [
        // Reverse so the list goes top-of-chain first (nearest-first → farthest-first).
        ...[...parents].reverse().map((p) => ({
          key: p.listingId,
          name: p.name,
          tier: tierOf({ orgKind: p.orgKind }),
          href: `/isletme/${p.listingId}`,
        })),
        {
          key: "self",
          name: data?.listing.name ?? "",
          tier: tierOf({ orgKind: content.orgKind, entityType: content.entityType ?? data?.listing.entity_type }),
          isCurrent: true,
        },
      ]
    : [];

  return (
    <>
      {jsonLd && <JsonLd data={jsonLd} />}
      {/* Ownership ladder: top-down breadcrumb above the hero. Only emitted when
          there are ancestors (ladderNodes is [] for solo listings). OwnershipLadder
          self-hides on empty so passing [] is safe but the check above avoids the
          lone-self-chip edge case explicitly. */}
      {ladderNodes.length > 0 && (
        <div className="mx-auto max-w-3xl px-4 pt-4">
          <OwnershipLadder nodes={ladderNodes} />
        </div>
      )}
      {/* Company/holding subsidiary roster. Parent chain removed — now in the top
          ladder above. Only rendered when there are subsidiaries — CompanyRoster
          self-hides too, but skipping the wrapper avoids phantom padding on leaf pages. */}
      {(content.subsidiaries?.length ?? 0) > 0 && (
        <div className="mx-auto max-w-3xl px-4 pt-4">
          <CompanyRoster
            subsidiaries={content.subsidiaries ?? []}
          />
        </div>
      )}
      <BusinessDetailClient
        // Remount on id change so the prop-seeded client state can't go stale
        // across a same-route listing→listing navigation.
        key={id}
        initialListing={initialListing}
        initialStats={data?.stats ?? null}
        initialFacts={content.facts}
        initialAncestorFacts={content.ancestorFacts}
        initialReviews={content.reviews}
        initialPhotos={photos}
      />
    </>
  );
}
