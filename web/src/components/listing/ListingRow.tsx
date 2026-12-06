"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { StarRating } from "@/components/ui/StarRating";
import { Badge } from "@/components/ui/Badge";
import { Thumbnail } from "@/components/ui/Thumbnail";
import { categoryBucketLabelKey } from "@/lib/categories/categoryIcon";

// Compact horizontal result row. The catalog carries no photos and (today) no
// reviews, so a grid of big 16/10 photo-cards renders as a wall of identical
// placeholders — lots of whitespace, few items per screen. This row puts the
// category icon, name, category·city and rating on ONE line each, so ~2× the
// results fit and the (thin) differentiators sit side by side. Used by search;
// ListingCard stays for the photo-led home grids.

interface ListingRowProps {
  id: string;
  name: string;
  entity_type: string;
  category_name?: string;
  city_name?: string;
  average_rating?: number;
  total_reviews?: number;
  primary_photo_url?: string;
  /** Catalog slug (`ov-<cat>-...`) or category_slug — drives the placeholder icon + label. */
  category?: string;
  fact_count?: number;
  has_tagsis?: boolean;
}

export function ListingRow({ id, name, entity_type, category_name, city_name, average_rating, total_reviews, primary_photo_url, category, fact_count, has_tagsis }: ListingRowProps) {
  const { t } = useTranslation();
  // Live search returns no joined category name, only a slug/code — bucket the
  // slug + Turkish name into a human label. A real category_name always wins.
  const bucketKey = categoryBucketLabelKey([category, name].filter(Boolean).join(" "), entity_type);
  const categoryLabel = category_name ?? (bucketKey ? t(bucketKey) : undefined);
  const reviewCount = total_reviews || 0;

  return (
    <Link
      href={`/isletme/${id}`}
      className="group flex items-center gap-3 sm:gap-4 p-3 bg-bilinc-surface border border-bilinc-border rounded-2xl hover:shadow-md hover:border-bilinc-primary/40 transition"
    >
      {/* Icon / photo tile */}
      <div className="relative h-16 w-16 flex-shrink-0 overflow-hidden rounded-xl">
        <Thumbnail src={primary_photo_url} name={name} seed={id} category={category} entityType={entity_type} />
      </div>

      {/* Text */}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h3 className="truncate text-[15px] font-semibold text-bilinc-text group-hover:text-bilinc-primary transition">{name}</h3>
          {entity_type && (
            <span className="flex-shrink-0">
              <Badge variant="primary" size="sm">{t("common:entityType." + entity_type, { defaultValue: entity_type })}</Badge>
            </span>
          )}
        </div>

        {(categoryLabel || city_name) && (
          <p className="mt-0.5 truncate text-xs text-bilinc-text-tertiary">
            {categoryLabel}
            {categoryLabel && city_name && " · "}
            {city_name}
          </p>
        )}

        <div className="mt-1 flex items-center gap-2">
          {reviewCount > 0 ? (
            <span className="flex items-center gap-1.5">
              <StarRating rating={average_rating || 0} size="sm" />
              <span className="text-xs font-medium text-bilinc-text">{(average_rating || 0).toFixed(1)}</span>
              <span className="text-xs text-bilinc-text-tertiary">· {t("business:reviewCount", { count: reviewCount })}</span>
            </span>
          ) : (
            <span className="text-xs text-bilinc-text-tertiary">{t("home:listing.noReviews")}</span>
          )}
          {fact_count != null && fact_count > 0 && (
            <span className={`inline-flex items-center gap-1 text-[11px] font-semibold ${has_tagsis ? "text-bilinc-alert" : "text-bilinc-primary"}`}>
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                {has_tagsis
                  ? <path d="M12 9v4M12 17h.01M10.3 3.9L2.1 18a2 2 0 001.7 3h16.4a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z" />
                  : <><path d="M9 12l2 2 4-4" /><circle cx="12" cy="12" r="9" /></>}
              </svg>
              {has_tagsis ? t("home:listing.tagsisBadge", { count: fact_count }) : t("home:listing.factBadge", { count: fact_count })}
            </span>
          )}
        </div>
      </div>

      {/* Chevron */}
      <svg className="w-5 h-5 flex-shrink-0 text-bilinc-text-tertiary group-hover:text-bilinc-primary transition" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
      </svg>
    </Link>
  );
}
