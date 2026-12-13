"use client";

import { useState, useEffect, useCallback, useMemo, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { DatabaseService } from "@/lib/database";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Skeleton } from "@/components/ui/Skeleton";
import { SearchBar } from "@/components/ui/SearchBar";
import { ListingRow } from "@/components/listing/ListingRow";
import { EmptyState } from "@/components/ui/EmptyState";
import { Pagination } from "@/components/ui/Pagination";
import { buttonClasses } from "@/components/ui/buttonVariants";
import { SuggestListingCta } from "@/components/listing/SuggestListingCta";
import type { City, SearchResult } from "@/lib/types";

// min-rating filter removed: searchListings ignores minRating server-side (dead filter)

const ITEMS_PER_PAGE = 20;

function SearchSkeleton() {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-[88px] rounded-2xl" />)}
    </div>
  );
}

function SearchContent() {
  const { t } = useTranslation();
  const searchParams = useSearchParams();
  const router = useRouter();
  const initialQuery = searchParams.get("q") || "";
  const initialPage = Number(searchParams.get("sayfa")) || 1;

  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [cities, setCities] = useState<City[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [page, setPage] = useState(initialPage);
  const [totalPages, setTotalPages] = useState(1);

  // Filters
  const [entityType, setEntityType] = useState<string>("");
  const [cityCode, setCityCode] = useState<string>("");

  useEffect(() => {
    DatabaseService.getCities().then(setCities).catch(() => {});
  }, []);

  // Search proxy returns only a city CODE; resolve it to a display name from the
  // cities list (already loaded for the filter) so cards can show the city.
  const cityNameByCode = useMemo(
    () => new Map(cities.map((c) => [c.code, c.name])),
    [cities],
  );

  const doSearch = useCallback(async (q: string, p: number) => {
    setLoading(true);
    setError(false);
    try {
      const data = await DatabaseService.searchListings({
        query: q,
        entityType: entityType || undefined,
        cityCode: cityCode || undefined,
        limit: ITEMS_PER_PAGE,
        offset: (p - 1) * ITEMS_PER_PAGE,
      });
      setResults(data);
      // Estimate: API returns no total COUNT; if a full page came back, assume at least one more.
      // Do NOT replace with a computed total — the backend doesn't return one.
      setTotalPages(data.length < ITEMS_PER_PAGE ? p : p + 1);
    } catch {
      // Surface failure instead of masquerading as "no results" — the empty
      // state would otherwise read as "nothing matched" when the request died.
      setResults([]);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [entityType, cityCode]);

  useEffect(() => {
    if (query.trim()) {
      doSearch(query, page);
    }
  }, [query, page, doSearch]);

  const handleSearch = useCallback((q: string) => {
    setQuery(q);
    setPage(1);
    const params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    router.replace(`/ara?${params.toString()}`, { scroll: false });
  }, [router]);

  const handleSuggestionClick = useCallback((listingId: string) => {
    router.push(`/isletme/${listingId}`);
  }, [router]);

  const handlePageChange = useCallback((newPage: number) => {
    setPage(newPage);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const entityTypes = [
    { value: "", label: t("search:filters.all") },
    { value: "business", label: t("common:entityType.business") },
    { value: "product", label: t("common:entityType.product") },
    { value: "brand", label: t("common:entityType.brand") },
  ];

  return (
    <div>
      {/* Search header — compact echo of the home hero: gradient band + a
          centred, width-constrained search bar and an inline filter row.
          Filters live here (not a left rail) so the results below can run the
          full container width, matching the home page's full-bleed sections. */}
      <section className="bg-gradient-to-b from-bilinc-primary-light to-transparent py-10 md:py-14">
        <Container>
          <div className="mx-auto max-w-2xl">
            <h1 className="mb-6 text-center font-serif font-semibold tracking-tight text-3xl md:text-4xl text-bilinc-text">
              {t("search:pageTitle")}
            </h1>
            <SearchBar
              placeholder={t("search:placeholderWeb")}
              defaultValue={initialQuery}
              onSearch={handleSearch}
              onSuggestionClick={handleSuggestionClick}
              loading={loading}
              size="lg"
            />
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {entityTypes.map((et) => (
                <button
                  key={et.value}
                  onClick={() => { setEntityType(et.value); setPage(1); }}
                  aria-pressed={entityType === et.value}
                  className={`px-3.5 py-1.5 text-sm rounded-full border transition ${
                    entityType === et.value
                      ? "bg-bilinc-primary text-white border-bilinc-primary"
                      : "bg-bilinc-surface text-bilinc-text-secondary border-bilinc-border hover:border-bilinc-primary"
                  }`}
                >
                  {et.label}
                </button>
              ))}
              <select
                id="city-filter"
                aria-label={t("search:filters.city")}
                value={cityCode}
                onChange={(e) => { setCityCode(e.target.value); setPage(1); }}
                className="px-3.5 py-1.5 bg-bilinc-surface text-bilinc-text-secondary text-sm rounded-full border border-bilinc-border hover:border-bilinc-primary focus:outline-none focus:ring-2 focus:ring-bilinc-primary/30 transition"
              >
                <option value="">{t("search:filters.allCities")}</option>
                {cities.map((city) => (
                  <option key={city.code} value={city.code}>{city.name}</option>
                ))}
              </select>
            </div>
          </div>
        </Container>
      </section>

      <Container className="py-12">
        {loading ? (
          <SearchSkeleton />
        ) : results.length > 0 ? (
          <>
            <SectionHeading
              title={query.trim() ? t("search:resultsFor", { query: query.trim() }) : t("search:filters.all")}
              aside={t("search:resultCount", { count: results.length })}
            />
            <div className="grid gap-4 lg:grid-cols-2">
              {results.map((r) => (
                <ListingRow
                  key={r.id}
                  id={r.id}
                  name={r.name}
                  entity_type={r.entity_type}
                  category_name={r.category_name}
                  city_name={r.city_name ?? (r.city_code ? cityNameByCode.get(r.city_code) : undefined)}
                  average_rating={r.average_rating}
                  total_reviews={r.total_reviews}
                  primary_photo_url={r.primary_photo_url}
                  category={r.category_slug ?? r.slug}
                />
              ))}
            </div>
            <Pagination currentPage={page} totalPages={totalPages} onPageChange={handlePageChange} />
          </>
        ) : error ? (
          <div className="flex flex-col items-center">
            <EmptyState title={t("search:error.title")} subtitle={t("search:error.subtitle")} icon="info" />
            <button
              type="button"
              onClick={() => doSearch(query, page)}
              className={buttonClasses("outline", "md") + " mt-4"}
            >
              {t("common:actions.retry")}
            </button>
          </div>
        ) : query.trim() ? (
          <div className="flex flex-col items-center">
            <EmptyState title={t("common:empty.noResults")} subtitle={t("search:empty.noResultsSubtitleWeb")} icon="search" />
            <SuggestListingCta />
          </div>
        ) : (
          <EmptyState title={t("search:empty.promptTitle")} subtitle={t("search:empty.promptSubtitle")} icon="search" />
        )}
      </Container>
    </div>
  );
}

export default function SearchPage() {
  return (
    <Suspense fallback={<div className="py-12"><Container><SearchSkeleton /></Container></div>}>
      <SearchContent />
    </Suspense>
  );
}
