"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useTranslation, Trans } from "react-i18next";
import { DatabaseService } from "@/lib/database";
import { Container } from "@/components/ui/Container";
import { SiteSearch } from "@/components/layout/SiteSearch";
import { buttonClasses } from "@/components/ui/buttonVariants";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { StatCounter } from "@/components/ui/StatCounter";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { FactCard } from "@/components/fact/FactCard";
import { AlertCard } from "@/components/fact/AlertCard";
import { useBlockedUsers } from "@/hooks/useBlockedUsers";
import { CategoryTile } from "@/components/category/CategoryTile";
import { ListingCard } from "@/components/listing/ListingCard";
import { BrandCard } from "@/components/listing/BrandCard";
import { HOME_CATEGORIES, categoryName } from "@/lib/categories/homeCategories";
import { tallyFactCounts, tierSafetyAlerts } from "@/lib/facts/factStats";
import type { PopularBrandCard } from "@/lib/database";
import type { Listing, Fact } from "@/lib/types";

type LocationState = "idle" | "requesting" | "granted" | "denied";

type Alert = Fact & { isFresh: boolean };

function CardGridSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }).map((_, i) => (
        <Skeleton key={i} className="h-44" />
      ))}
    </div>
  );
}

export default function HomePage() {
  const { t, i18n } = useTranslation();
  // Hide community facts authored by users the viewer has blocked (App Store 1.2).
  // Ministry/source-backed facts have the system author id, so they're unaffected.
  const { blocked } = useBlockedUsers();

  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [brands, setBrands] = useState<PopularBrandCard[]>([]);
  const [trending, setTrending] = useState<Listing[]>([]);
  const [verifiedFacts, setVerifiedFacts] = useState<Fact[]>([]);
  const [disputedFacts, setDisputedFacts] = useState<Fact[]>([]);
  const [tallies, setTallies] = useState<Record<string, { verify: number; dispute: number }>>({});
  const [factCounts, setFactCounts] = useState<Record<string, { verifiedCount: number; hasTagsis: boolean }>>({});
  const [loading, setLoading] = useState(true);

  // Location-gated "nearby businesses" rail. Stays hidden until the user opts
  // in (mirrors mobile). `nearbyLoaded` distinguishes "still fetching" from
  // "fetched, nothing nearby".
  const [locState, setLocState] = useState<LocationState>("idle");
  const [nearby, setNearby] = useState<Listing[]>([]);
  const [nearbyLoaded, setNearbyLoaded] = useState(false);

  useEffect(() => {
    async function load() {
      try {
        const [tf, br, trend, vf, disputed] = await Promise.all([
          DatabaseService.getSafetyAlerts(6).catch(() => []),
          // Popular brands: most products, then engagement. Self-hides empty.
          DatabaseService.getPopularBrands(8).catch(() => []),
          // Popular businesses ranked by recent engagement (reviews + verified
          // facts) via the Supabase RPC; self-hides on a fresh catalog. Mirrors
          // the mobile home rail.
          DatabaseService.getTrendingListings(6).catch(() => []),
          // Over-fetch verified so the band still fills 4 after we drop the
          // facts already surfaced in the alert band above (no double render).
          DatabaseService.getRecentVerifiedFacts(10).catch(() => []),
          DatabaseService.getDisputedFacts(4).catch(() => []),
        ]);
        const tiered = tierSafetyAlerts(tf as Fact[], Date.now());
        const alertIds = new Set(tiered.map((f) => f.id));
        setAlerts(tiered);
        setBrands(br as PopularBrandCard[]);
        setTrending(trend as Listing[]);
        // Fact-count badges for the trending cards (facts are the core signal).
        // Merge (not replace) so the nearby rail's counts can coexist.
        DatabaseService.getListingsFactCounts((trend as Listing[]).map((l) => l.id))
          .then((r) => setFactCounts((prev) => ({ ...prev, ...tallyFactCounts(r) })))
          .catch(() => {});
        // Exclude alert-band facts so nothing renders twice; then take 4.
        setVerifiedFacts((vf as Fact[]).filter((f) => !alertIds.has(f.id)).slice(0, 4));
        setDisputedFacts(disputed as Fact[]);

        const disputedIds = (disputed as Fact[]).map((f) => f.id);
        DatabaseService.getFactCheckTallies(disputedIds).then(setTallies).catch(() => {});
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  // Resolve nearby businesses for a coordinate + their fact-count badges.
  async function loadNearby(latitude: number, longitude: number) {
    try {
      const rows = await DatabaseService.searchNearby({ latitude, longitude, radiusKm: 10, limit: 9 });
      setNearby(rows);
      DatabaseService.getListingsFactCounts(rows.map((l) => l.id))
        .then((r) => setFactCounts((prev) => ({ ...prev, ...tallyFactCounts(r) })))
        .catch(() => {});
    } catch {
      setNearby([]);
    } finally {
      setNearbyLoaded(true);
    }
  }

  function getPosition(): Promise<GeolocationPosition> {
    return new Promise((resolve, reject) =>
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: false,
        timeout: 10000,
        maximumAge: 300000,
      }),
    );
  }

  // On mount: if permission is already granted, fetch silently; if it was
  // denied, keep the rail hidden; otherwise show the opt-in card.
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocState("denied");
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const perm = await navigator.permissions?.query({ name: "geolocation" as PermissionName });
        if (cancelled) return;
        if (perm?.state === "granted") {
          setLocState("granted");
          const pos = await getPosition();
          if (!cancelled) await loadNearby(pos.coords.latitude, pos.coords.longitude);
        } else if (perm?.state === "denied") {
          setLocState("denied");
        }
        // "prompt" or no Permissions API → stay idle, show the opt-in card.
      } catch {
        /* keep idle — opt-in card shown */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function enableLocation() {
    setLocState("requesting");
    try {
      const pos = await getPosition();
      setLocState("granted");
      await loadNearby(pos.coords.latitude, pos.coords.longitude);
    } catch {
      setLocState("denied");
    }
  }

  const visibleVerified = verifiedFacts.filter((f) => !blocked.has(f.user_id));
  const visibleDisputed = disputedFacts.filter((f) => !blocked.has(f.user_id));

  return (
    <div>
      {/* Hero */}
      <section className="bg-gradient-to-b from-bilinc-primary-light to-transparent py-20 md:py-28">
        <Container className="text-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-bilinc-border bg-bilinc-surface px-3.5 py-1.5 text-xs font-semibold text-bilinc-primary">
            <span className="w-1.5 h-1.5 rounded-full bg-bilinc-verified" />
            {t("home:hero.eyebrow")}
          </span>
          <h1 className="mx-auto mt-6 max-w-3xl font-serif font-semibold tracking-tight leading-[1.05] text-5xl md:text-6xl text-bilinc-text">
            <Trans
              i18nKey="home:hero.webTitle"
              components={{ em: <em className="italic text-bilinc-primary" /> }}
            />
          </h1>
          <p className="mx-auto mt-5 max-w-xl text-lg text-bilinc-text-secondary">
            {t("home:hero.webSubtitle")}
          </p>
          <div className="mx-auto mt-8 max-w-xl">
            <SiteSearch
              variant="hero"
              placeholder={t("home:searchPlaceholder")}
              submitLabel={t("home:hero.searchCta")}
            />
          </div>
          <div className="mt-9 flex items-center justify-center gap-10">
            <StatCounter value="81" label={t("home:trust.cities")} />
            <StatCounter value={String(verifiedFacts.length)} label={t("home:trust.facts")} />
          </div>
        </Container>
      </section>

      <Container className="space-y-16 py-12">
        {/* Safety Alerts (verified safety + health facts; severity-framed) */}
        <section>
          <SectionHeading
            title={t("home:sections.safetyAlerts")}
            tone="alert"
            moreHref="/ara"
            moreLabel={t("home:sections.safetyThisWeek", {
              count: alerts.filter((a) => a.isFresh).length,
            })}
          />
          {loading ? (
            <CardGridSkeleton />
          ) : alerts.length > 0 ? (
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {alerts.map((fact) => (
                <AlertCard key={fact.id} fact={fact} ongoing={!fact.isFresh} />
              ))}
            </div>
          ) : (
            <EmptyState title={t("home:empty.tagsis")} icon="info" />
          )}
        </section>

        {/* Verified + Disputed band */}
        <section className="grid gap-8 md:grid-cols-2">
          {/* Verified */}
          <div>
            <SectionHeading title={t("home:sections.verifiedFacts")} tone="verified" />
            {loading ? (
              <div className="space-y-4">
                <Skeleton className="h-32" />
                <Skeleton className="h-32" />
              </div>
            ) : visibleVerified.length > 0 ? (
              <div className="space-y-4">
                {visibleVerified.map((fact) => (
                  <FactCard key={fact.id} fact={fact} variant="verified" />
                ))}
              </div>
            ) : (
              <EmptyState title={t("home:empty.verified")} icon="star" />
            )}
          </div>
          {/* Disputed */}
          <div>
            <SectionHeading title={t("home:sections.disputedClaims")} tone="amber" />
            {loading ? (
              <div className="space-y-4">
                <Skeleton className="h-32" />
                <Skeleton className="h-32" />
              </div>
            ) : visibleDisputed.length > 0 ? (
              <div className="space-y-4">
                {visibleDisputed.map((fact) => (
                  <FactCard
                    key={fact.id}
                    fact={fact}
                    variant="disputed"
                    tally={tallies[fact.id] ?? { verify: 0, dispute: 0 }}
                  />
                ))}
              </div>
            ) : (
              <EmptyState title={t("home:empty.disputed")} icon="info" />
            )}
          </div>
        </section>

        {/* Categories */}
        <section>
          <SectionHeading
            title={t("home:sections.categories")}
            moreHref="/ara"
            moreLabel={t("home:sections.viewAll")}
          />
          <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
            {HOME_CATEGORIES.map((c) => (
              <CategoryTile
                key={c.slug}
                slug={c.slug}
                icon={c.icon}
                name={categoryName(c, i18n.language)}
              />
            ))}
          </div>
        </section>

        {/* Popular businesses — ranked by recent engagement (reviews + verified
            facts) via the trending RPC, hydrated from the catalog. Self-hides on
            a fresh catalog with no engagement yet (no nonsense rows). Mirrors the
            mobile home rail. */}
        {loading ? (
          <section>
            <SectionHeading title={t("home:sections.popularBusinesses")} />
            <CardGridSkeleton />
          </section>
        ) : trending.length > 0 ? (
          <section>
            <SectionHeading
              title={t("home:sections.popularBusinesses")}
              moreHref="/ara"
              moreLabel={t("home:sections.viewAll")}
            />
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {trending.map((listing) => (
                <ListingCard
                  key={listing.id}
                  id={listing.id}
                  name={listing.name}
                  entity_type={listing.entity_type}
                  city_name={listing.city_name}
                  average_rating={listing.average_rating}
                  total_reviews={listing.total_reviews}
                  primary_photo_url={listing.primary_photo_url}
                  category={listing.category_slug}
                  fact_count={factCounts[listing.id]?.verifiedCount}
                  has_tagsis={factCounts[listing.id]?.hasTagsis}
                />
              ))}
            </div>
          </section>
        ) : null}

        {/* Businesses near you — opt-in, location-gated. Hidden when the user
            declined or nothing is nearby; no fabricated "popular" fallback. */}
        {locState === "idle" ? (
          <section className="rounded-3xl border border-bilinc-border bg-bilinc-surface p-8 text-center md:p-10">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-bilinc-primary-light text-bilinc-primary">
              <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                <path d="M12 21s7-5.5 7-11a7 7 0 10-14 0c0 5.5 7 11 7 11z" />
                <circle cx="12" cy="10" r="2.5" />
              </svg>
            </div>
            <h2 className="mt-4 font-serif text-2xl font-semibold text-bilinc-text">{t("home:location.title")}</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-bilinc-text-secondary">{t("home:location.description")}</p>
            <button
              type="button"
              onClick={enableLocation}
              className={`${buttonClasses("primary", "lg")} mt-6`}
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                <path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" />
              </svg>
              {t("home:location.enable")}
            </button>
          </section>
        ) : locState === "requesting" || (locState === "granted" && !nearbyLoaded) ? (
          <section>
            <SectionHeading title={t("home:sections.nearbyBusinesses")} />
            <CardGridSkeleton />
          </section>
        ) : locState === "granted" && nearby.length > 0 ? (
          <section>
            <SectionHeading
              title={t("home:sections.nearbyBusinesses")}
              moreHref="/ara"
              moreLabel={t("home:sections.viewAll")}
            />
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {nearby.map((listing) => (
                <ListingCard
                  key={listing.id}
                  id={listing.id}
                  name={listing.name}
                  entity_type={listing.entity_type}
                  city_name={listing.city_name}
                  average_rating={listing.average_rating}
                  total_reviews={listing.total_reviews}
                  primary_photo_url={listing.primary_photo_url}
                  category={listing.category_slug}
                  fact_count={factCounts[listing.id]?.verifiedCount}
                  has_tagsis={factCounts[listing.id]?.hasTagsis}
                />
              ))}
            </div>
          </section>
        ) : locState === "granted" ? (
          // Granted but nothing came back — say so instead of silently
          // vanishing (the rail's absence read as a bug).
          <section>
            <SectionHeading title={t("home:sections.nearbyBusinesses")} />
            <EmptyState title={t("home:empty.nearby")} icon="info" />
          </section>
        ) : null}

        {/* Popular Brands — most products, then engagement. Hidden until the
            catalog carries brands with products (no nonsense rows). */}
        {loading ? (
          <section>
            <SectionHeading title={t("home:sections.popularBrands")} />
            <CardGridSkeleton />
          </section>
        ) : brands.length > 0 ? (
          <section>
            <SectionHeading
              title={t("home:sections.popularBrands")}
              moreHref="/ara"
              moreLabel={t("home:sections.viewAll")}
            />
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {brands.map((b) => (
                <BrandCard
                  key={b.id}
                  id={b.id}
                  name={b.name}
                  product_count={b.product_count}
                  average_rating={b.average_rating}
                  total_reviews={b.total_reviews}
                  primary_photo_url={b.primary_photo_url}
                />
              ))}
            </div>
          </section>
        ) : null}

        {/* Join band */}
        <section className="flex flex-col gap-8 rounded-3xl bg-bilinc-brand p-10 text-white md:flex-row md:items-center md:justify-between md:gap-8 md:p-12">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-white/65">
              {t("home:join.label")}
            </span>
            <h2 className="mt-2 max-w-md font-serif font-semibold text-3xl leading-tight tracking-tight">
              {t("home:join.title")}
            </h2>
            <p className="mt-3 max-w-md text-[15px] text-white/75">{t("home:join.body")}</p>
            <div className="mt-6 flex flex-wrap gap-8">
              <div>
                <div className="font-serif font-semibold text-2xl">+10</div>
                <div className="mt-0.5 text-[13px] text-white/70">{t("home:join.perReview")}</div>
              </div>
              <div>
                <div className="font-serif font-semibold text-2xl">+25</div>
                <div className="mt-0.5 text-[13px] text-white/70">{t("home:join.perFact")}</div>
              </div>
              <div>
                <div className="font-serif font-semibold text-2xl">100</div>
                <div className="mt-0.5 text-[13px] text-white/70">{t("home:join.threshold")}</div>
              </div>
            </div>
          </div>
          <Link
            href="/kayit"
            className={`${buttonClasses("amber", "xl")} shrink-0 self-start md:self-auto`}
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            {t("home:join.cta")}
          </Link>
        </section>
      </Container>
    </div>
  );
}
