"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { CategoryTile } from "@/components/category/CategoryTile";
import { ListingCard } from "@/components/listing/ListingCard";
import { EmptyState } from "@/components/ui/EmptyState";
import type { Category, SearchResult } from "@/lib/types";

interface CityHubClientProps {
  cityName: string;
  citySlug: string;
  categories: Category[];
  listings: SearchResult[];
}

// City landing page (businesses only — products/brands are non-geographic).
// Fully server-seeded via props: content ships in the initial HTML for crawlers
// and LCP. Category tiles deep-link to /sehir/<city>/<category> (the local-query
// pages); the listing grid is a sample of the city's businesses.
export default function CityHubClient({ cityName, citySlug, categories, listings }: CityHubClientProps) {
  const { t } = useTranslation();

  return (
    <Container className="py-8">
      <nav className="mb-6 flex items-center gap-2 text-sm text-bilinc-text-tertiary">
        <Link href="/" className="hover:text-bilinc-primary transition">
          {t("category:breadcrumb.home")}
        </Link>
        <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
        </svg>
        <span className="font-medium text-bilinc-text">{cityName}</span>
      </nav>

      <header className="mb-8">
        <h1 className="font-serif text-3xl font-semibold tracking-tight text-bilinc-text md:text-4xl">
          {cityName}
        </h1>
        <p className="mt-2 text-bilinc-text-secondary">{t("category:city.lead", { city: cityName })}</p>
      </header>

      {categories.length > 0 && (
        <section className="mb-10">
          <SectionHeading title={t("category:city.browseByCategory")} />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {categories.map((cat) => (
              <CategoryTile
                key={cat.id}
                slug={cat.slug}
                name={cat.name}
                icon={cat.icon || "default"}
                href={`/sehir/${citySlug}/${cat.slug}`}
              />
            ))}
          </div>
        </section>
      )}

      <section>
        <SectionHeading title={t("category:city.businesses")} />
        {listings.length > 0 ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {listings.map((l) => (
              <ListingCard
                key={l.id}
                id={l.id}
                name={l.name}
                entity_type={l.entity_type}
                category_name={l.category_name}
                district_name={l.district_name}
                city_name={l.city_name ?? cityName}
                average_rating={l.average_rating}
                total_reviews={l.total_reviews}
                primary_photo_url={l.primary_photo_url}
                category={l.category_slug ?? l.slug}
              />
            ))}
          </div>
        ) : (
          <EmptyState title={t("category:empty.noBusinesses")} icon="list" />
        )}
      </section>
    </Container>
  );
}
