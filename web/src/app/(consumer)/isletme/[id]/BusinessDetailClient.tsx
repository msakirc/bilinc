"use client";

import { useState, useEffect } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { DatabaseService } from "@/lib/database";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { StarRating } from "@/components/ui/StarRating";
import { Badge } from "@/components/ui/Badge";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { buttonClasses } from "@/components/ui/buttonVariants";
import { ListingFacts } from "@/components/listing/ListingFacts";
import { ListingReviews } from "@/components/listing/ListingReviews";
import { RatingDistribution } from "@/components/listing/RatingDistribution";
import { PhotoAttribution } from "@/components/listing/PhotoAttribution";
import { ReportButton } from "@/components/moderation/ReportButton";
import { BlockedUsersProvider, useBlockedUsers } from "@/hooks/useBlockedUsers";
import { pickHeroPhoto, heroView } from "@/lib/listingPhotos";
import { useTranslation } from "react-i18next";
import { DEMO_MODE } from "@/lib/demo/flag";
import type { Listing, ListingStats, Fact, Review, ListingPhoto } from "@/lib/types";

// ── Facts section (must be inside BlockedUsersProvider to read the shared context) ──

interface FactsSectionProps {
  loading: boolean;
  facts: Fact[];
  ancestorFacts: Fact[];
  stats: ListingStats | null;
}

function FactsSection({ loading, facts, ancestorFacts, stats }: FactsSectionProps) {
  const { t } = useTranslation();
  const { blocked } = useBlockedUsers();

  // Compute the post-block-filter visible list — same predicate ListingFacts uses.
  // This keeps the header count and the empty-state decision in sync with what
  // ListingFacts actually renders (blocked authors' cards are hidden there too).
  const allFacts = [...facts, ...ancestorFacts];
  const visibleFacts = allFacts.filter((f) => !blocked.has(f.user_id));

  // Header count logic:
  //   • Any facts loaded → show the visible (post-block) count.
  //   • No facts loaded yet (loading/initial state) → fall back to stats.total_facts.
  //   • No facts and no stats → omit the parenthetical entirely.
  const countSuffix =
    allFacts.length > 0
      ? ` (${visibleFacts.length})`
      : stats
        ? ` (${stats.total_facts})`
        : "";

  return (
    <section>
      {/* Count reflects visible (post-block-filter) facts so the number always
          matches the rendered card count — including the all-blocked edge case. */}
      <SectionHeading
        title={`${t("business:sections.factsCount")}${countSuffix}`}
        tone="verified"
      />
      {loading ? (
        <div className="space-y-4"><Skeleton className="h-28" /><Skeleton className="h-28" /></div>
      ) : visibleFacts.length > 0 ? (
        <ListingFacts facts={allFacts} />
      ) : (
        <EmptyState title={t("business:empty.noFacts")} subtitle={t("business:empty.noFactsSubtitle")} icon="info" />
      )}
    </section>
  );
}

interface BusinessDetailClientProps {
  initialListing?: Listing | null;
  initialStats?: ListingStats | null;
  initialFacts?: Fact[];
  initialAncestorFacts?: Fact[];
  initialReviews?: Review[];
  initialPhotos?: ListingPhoto[];
}

export default function BusinessDetailClient({
  initialListing = null,
  initialStats = null,
  initialFacts = [],
  initialAncestorFacts = [],
  initialReviews = [],
  initialPhotos = [],
}: BusinessDetailClientProps = {}) {
  const { t } = useTranslation();
  const params = useParams<{ id: string }>();
  const id = params.id;

  const [listing, setListing] = useState<Listing | null>(initialListing);
  const [stats, setStats] = useState<ListingStats | null>(initialStats);
  const [facts, setFacts] = useState<Fact[]>(initialFacts);
  const [ancestorFacts, setAncestorFacts] = useState<Fact[]>(initialAncestorFacts);
  const [reviews, setReviews] = useState<Review[]>(initialReviews);
  const [photos, setPhotos] = useState<ListingPhoto[]>(initialPhotos);
  // Server-seeded → render immediately; only the (rare) unseeded path spins.
  const [loading, setLoading] = useState(!initialListing);
  const [error, setError] = useState("");
  // Hero is the LCP element on this (indexable) page. A dead/hotlink-blocked
  // catalog photo URL would otherwise render a broken image — fall back to the
  // initial-letter placeholder, mirroring Thumbnail's onError handling.
  const [heroFailed, setHeroFailed] = useState(false);
  // When the chosen listing_photos hero url 404s (Panoramax GDPR-deletion), fall
  // back to the DynamoDB serving photo (if distinct) BEFORE the placeholder —
  // don't hide a working OFF/Commons image behind a dead hotlink.
  const [heroFellBack, setHeroFellBack] = useState(false);

  useEffect(() => {
    if (!id || initialListing) return; // SSR-seeded: skip the client fetch.
    async function load() {
      try {
        const [l, s, f, r, p] = await Promise.all([
          DatabaseService.getListing(id),
          DatabaseService.getListingStats(id).catch(() => null),
          DatabaseService.getListingFacts(id, 20).catch(() => []),
          DatabaseService.getListingReviews(id, 20).catch(() => []),
          DatabaseService.getListingPhotos(id).catch(() => []),
        ]);
        setListing(l); setStats(s); setFacts(f); setReviews(r); setPhotos(p);
      } catch {
        setError(t("business:notFound"));
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [id, t, initialListing]);

  if (error || (!loading && !listing)) {
    return (
      <Container className="py-16">
        <EmptyState title={error || t("business:notFound")} icon="info" />
      </Container>
    );
  }

  // Hero source: a `listing_photos` row (Panoramax hotlink / user / owner) wins
  // over the DynamoDB serving photo, and carries the mandatory CC-BY-SA credit.
  const hero = pickHeroPhoto(photos, listing?.primary_photo_url ?? undefined);
  // heroView owns the fallback invariant (drops attribution + report id once we
  // fall back to the serving image). See lib/listingPhotos.ts.
  const hv = heroView(hero, listing?.primary_photo_url ?? undefined, heroFellBack);
  const onHeroError = () => (hv.canFallback ? setHeroFellBack(true) : setHeroFailed(true));

  return (
    <BlockedUsersProvider>
    <div>
      {/* Breadcrumb */}
      <Container className="pt-6">
        <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm text-bilinc-text-tertiary">
          <Link href="/" className="hover:text-bilinc-primary transition-colors">
            {t("category:breadcrumb.home")}
          </Link>
          <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
          <span className="truncate font-medium text-bilinc-text">{listing?.name ?? "…"}</span>
        </nav>
      </Container>

      {/* Hero */}
      <section className="bg-bilinc-surface-secondary">
        {loading ? (
          <div className="h-64 md:h-80"><Skeleton className="h-full w-full rounded-none" /></div>
        ) : hv.url && !heroFailed ? (
          <div className="relative h-64 md:h-80 overflow-hidden">
            {/* LCP element: eager + high priority so it starts fetching before
                below-fold work. Container owns the fixed height → no CLS.
                onError → serving fallback, then placeholder (Panoramax hotlinks
                can 404 on GDPR deletion; OFF/Commons can rate-limit). */}
            <img
              src={hv.url}
              alt={listing?.name ?? ""}
              loading="eager"
              fetchPriority="high"
              decoding="async"
              onError={onHeroError}
              className="h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/55 to-transparent" />
            {/* Mandatory CC-BY-SA credit for Panoramax/Commons (null for user/owner). */}
            {hv.attribution && (
              <div className="absolute bottom-2 left-2 z-10 max-w-[85%]">
                <PhotoAttribution attribution={hv.attribution} />
              </div>
            )}
            {/* Per-photo takedown — reports content_type='listing_photo' (decide_report
                'hide' → status='rejected'). Only on a real listing_photos row. */}
            {hv.reportId && (
              <div className="absolute bottom-2 right-2 z-10 rounded-full bg-black/45 px-1 text-white">
                <ReportButton contentType="listing_photo" contentId={hv.reportId} />
              </div>
            )}
          </div>
        ) : (
          <div className="flex h-48 md:h-60 items-center justify-center bg-gradient-to-br from-bilinc-primary-light to-transparent">
            <span className="font-serif text-7xl font-semibold text-bilinc-primary/40">
              {listing?.name?.charAt(0) ?? "?"}
            </span>
          </div>
        )}

        <Container>
          <div className={`relative z-10 rounded-2xl border border-bilinc-border bg-bilinc-surface p-6 md:p-8 ${loading || (hv.url && !heroFailed) ? "-mt-16 md:-mt-20" : "mt-6"}`}>
            {loading ? (
              <div className="space-y-3">
                <Skeleton className="h-6 w-40" />
                <Skeleton className="h-9 w-2/3" />
                <Skeleton className="h-4 w-1/3" />
              </div>
            ) : listing ? (
              <>
                <div className="mb-3 flex flex-wrap items-start gap-2">
                  <Badge variant="primary">
                    {t("common:entityType." + listing.entity_type, { defaultValue: listing.entity_type })}
                  </Badge>
                  {listing.category_name &&
                    (listing.category_slug ? (
                      <Link href={`/kategori/${listing.category_slug}`}>
                        <Badge variant="info">{listing.category_name}</Badge>
                      </Link>
                    ) : (
                      <Badge variant="info">{listing.category_name}</Badge>
                    ))}
                  {listing.is_claimed && <Badge variant="verified">✓ {t("business:claimedBadge")}</Badge>}
                </div>
                <h1 className="font-serif text-3xl md:text-4xl font-semibold tracking-tight text-bilinc-text">
                  {listing.name}
                </h1>
                {(listing.city_name || listing.district_name) && (
                  <p className="mt-2 text-sm text-bilinc-text-tertiary">
                    {listing.district_name}
                    {listing.district_name && listing.city_name && ", "}
                    {listing.city_name &&
                      (listing.city_slug ? (
                        <Link
                          href={`/sehir/${listing.city_slug}`}
                          className="transition-colors hover:text-bilinc-primary hover:underline"
                        >
                          {listing.city_name}
                        </Link>
                      ) : (
                        listing.city_name
                      ))}
                  </p>
                )}
                {/* Fictional demo data has no map-data source to credit. */}
                {!DEMO_MODE && (<p className="mt-1 text-xs text-bilinc-text-tertiary">{t("business:osmAttribution")}</p>)}
                {listing.description && (
                  <p className="mt-4 max-w-2xl text-[15px] text-bilinc-text-secondary">{listing.description}</p>
                )}
                <div className="mt-5 flex items-center gap-3">
                  <span className="font-serif text-4xl font-semibold text-bilinc-text">
                    {(listing.average_rating || 0).toFixed(1)}
                  </span>
                  <div>
                    <StarRating rating={listing.average_rating || 0} size="md" />
                    <span className="block text-xs text-bilinc-text-tertiary">
                      {t("business:reviewCount", { count: listing.total_reviews || 0 })}
                    </span>
                  </div>
                </div>
              </>
            ) : null}
          </div>
        </Container>
      </section>

      <Container className="space-y-12 py-10">
        {/* Contribute CTAs — amber = your turn to act */}
        <div className="flex flex-col gap-3 sm:flex-row">
          <Link href={`/isletme/${id}/yorum-yaz`} className={buttonClasses("primary", "lg") + " flex-1 text-center"}>
            {t("business:actions.writeReview")}
          </Link>
          <Link href={`/isletme/${id}/bilgi-ekle`} className={buttonClasses("amber", "lg") + " flex-1 text-center"}>
            {t("business:actions.addFact")}
          </Link>
        </div>
        <Link href={`/sahiplen/${id}`} className="-mt-6 flex items-center justify-center gap-2 text-sm text-bilinc-primary hover:underline">
          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          {t("business:actions.claimOwnership")}
        </Link>

        {/* Facts FIRST (product premise) */}
        <FactsSection loading={loading} facts={facts} ancestorFacts={ancestorFacts} stats={stats} />

        {/* Rating distribution (only when reviews exist) */}
        {stats && stats.total_reviews > 0 && (
          <section>
            <SectionHeading title={t("business:sections.ratingDistribution")} tone="primary" />
            <RatingDistribution stats={stats} />
          </section>
        )}

        {/* Reviews */}
        <section>
          <SectionHeading
            title={`${t("business:sections.reviewsCount")}${stats ? ` (${stats.total_reviews})` : ""}`}
            tone="amber"
          />
          {loading ? (
            <div className="space-y-4"><Skeleton className="h-28" /><Skeleton className="h-28" /></div>
          ) : reviews.length > 0 ? (
            <ListingReviews reviews={reviews} />
          ) : (
            <EmptyState title={t("business:empty.noReviews")} subtitle={t("business:empty.noReviewsSubtitle")} icon="star" />
          )}
        </section>
      </Container>
    </div>
    </BlockedUsersProvider>
  );
}
