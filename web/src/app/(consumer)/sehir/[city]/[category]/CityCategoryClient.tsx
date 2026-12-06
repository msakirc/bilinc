"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { ListingCard } from "@/components/listing/ListingCard";
import { EmptyState } from "@/components/ui/EmptyState";
import type { SearchResult } from "@/lib/types";

interface CityCategoryClientProps {
  cityName: string;
  citySlug: string;
  categoryName: string;
  listings: SearchResult[];
}

// City × business-category page (/sehir/<city>/<category>) — the local-query
// target ("kadıköy kahvaltı"). Server-seeded; businesses only.
export default function CityCategoryClient({
  cityName,
  citySlug,
  categoryName,
  listings,
}: CityCategoryClientProps) {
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
        <Link href={`/sehir/${citySlug}`} className="hover:text-bilinc-primary transition">
          {cityName}
        </Link>
        <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
        </svg>
        <span className="font-medium text-bilinc-text">{categoryName}</span>
      </nav>

      <header className="mb-8">
        <h1 className="font-serif text-3xl font-semibold tracking-tight text-bilinc-text md:text-4xl">
          {categoryName}
        </h1>
        <p className="mt-2 text-bilinc-text-secondary">
          {t("category:city.categoryLead", { city: cityName, category: categoryName })}
        </p>
      </header>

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
                category_name={l.category_name ?? categoryName}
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
