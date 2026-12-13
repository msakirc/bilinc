"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { StarRating } from "@/components/ui/StarRating";
import { Badge } from "@/components/ui/Badge";
import { Thumbnail } from "@/components/ui/Thumbnail";
import { categoryBucketLabelKey } from "@/lib/categories/categoryIcon";

interface ListingCardProps {
  id: string;
  name: string;
  entity_type: string;
  category_name?: string;
  city_name?: string;
  district_name?: string;
  average_rating?: number;
  total_reviews?: number;
  primary_photo_url?: string;
  /** Catalog slug (`ov-<cat>-...`) or category_slug — drives the placeholder icon. */
  category?: string;
  fact_count?: number;
  has_tagsis?: boolean;
}

export function ListingCard({ id, name, entity_type, category_name, city_name, district_name, average_rating, total_reviews, primary_photo_url, category, fact_count, has_tagsis }: ListingCardProps) {
  const { t } = useTranslation();
  // The live search index returns no joined category name, only a slug/code, so
  // bucket the slug + Turkish name into a human label ("Kaymakamlık" → Resmî
  // Kurum). A real joined category_name (catalog detail) always wins.
  const bucketKey = categoryBucketLabelKey([category, name].filter(Boolean).join(" "), entity_type);
  const categoryLabel = category_name ?? (bucketKey ? t(bucketKey) : undefined);
  const reviewCount = total_reviews || 0;
  // District + city locality label (catalog serving items now carry district).
  const place = [district_name, city_name].filter(Boolean).join(", ");
  return (
    <Link href={`/isletme/${id}`} className="block group">
      <div className="bg-bilinc-surface border border-bilinc-border rounded-2xl overflow-hidden transition-all duration-200 hover:shadow-md hover:border-bilinc-primary/40 hover:-translate-y-0.5">
        {/* Photo */}
        <div className="aspect-[16/10] relative overflow-hidden">
          <Thumbnail
            src={primary_photo_url}
            name={name}
            seed={id}
            category={category}
            entityType={entity_type}
            imgClassName="group-hover:scale-105 transition-transform duration-300"
          />
          {fact_count != null && fact_count > 0 && (
            <span className={`absolute top-2.5 left-2.5 inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-1 rounded-md bg-bilinc-surface/95 backdrop-blur shadow-sm ${has_tagsis ? "text-bilinc-alert" : "text-bilinc-primary"}`}>
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                {has_tagsis
                  ? <path d="M12 9v4M12 17h.01M10.3 3.9L2.1 18a2 2 0 001.7 3h16.4a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z" />
                  : <><path d="M9 12l2 2 4-4" /><circle cx="12" cy="12" r="9" /></>}
              </svg>
              {has_tagsis ? t("home:listing.tagsisBadge", { count: fact_count }) : t("home:listing.factBadge", { count: fact_count })}
            </span>
          )}
        </div>
        {/* Info */}
        <div className="p-4">
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-base font-semibold text-bilinc-text group-hover:text-bilinc-primary transition line-clamp-1">{name}</h3>
            {entity_type && (
              <Badge variant="primary" size="sm">{t("common:entityType." + entity_type, { defaultValue: entity_type })}</Badge>
            )}
          </div>
          {(categoryLabel || place) && (
            <p className="text-xs text-bilinc-text-tertiary mt-1 line-clamp-1">
              {categoryLabel}
              {categoryLabel && place && " · "}
              {place}
            </p>
          )}
          {reviewCount > 0 ? (
            <div className="flex items-center justify-between mt-3">
              <div className="flex items-center gap-2">
                <StarRating rating={average_rating || 0} size="sm" />
                <span className="text-sm font-medium text-bilinc-text">{(average_rating || 0).toFixed(1)}</span>
              </div>
              <span className="text-xs text-bilinc-text-tertiary">{t("business:reviewCount", { count: reviewCount })}</span>
            </div>
          ) : (
            // Fresh catalog: every listing has 0 reviews, so an empty 0.0/★★★★★
            // row on every card is pure noise — show one muted line instead and
            // let category/city be the differentiator.
            <p className="mt-3 text-xs text-bilinc-text-tertiary">{t("home:listing.noReviews")}</p>
          )}
        </div>
      </div>
    </Link>
  );
}
