"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { StarRating } from "@/components/ui/StarRating";
import { Badge } from "@/components/ui/Badge";
import { Thumbnail } from "@/components/ui/Thumbnail";

interface BrandCardProps {
  id: string;
  name: string;
  product_count: number;
  average_rating?: number;
  total_reviews?: number;
  primary_photo_url?: string;
}

export function BrandCard({
  id,
  name,
  product_count,
  average_rating,
  total_reviews,
  primary_photo_url,
}: BrandCardProps) {
  const { t } = useTranslation();
  return (
    <Link href={`/isletme/${id}`} className="block group">
      <div className="bg-bilinc-surface border border-bilinc-border rounded-2xl overflow-hidden hover:shadow-md transition">
        {/* Logo / placeholder */}
        <div className="aspect-[16/10] relative overflow-hidden">
          <Thumbnail
            src={primary_photo_url}
            name={name}
            seed={id}
            entityType="brand"
            fit="contain"
            imgClassName="p-6 group-hover:scale-105 transition-transform duration-300"
          />
          <span className="absolute top-2.5 left-2.5 inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-1 rounded-md bg-bilinc-surface/95 backdrop-blur shadow-sm text-bilinc-primary">
            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <path d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10" />
            </svg>
            {t("home:brand.productCount", { count: product_count })}
          </span>
        </div>
        {/* Info */}
        <div className="p-4">
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-base font-semibold text-bilinc-text group-hover:text-bilinc-primary transition line-clamp-1">{name}</h3>
            <Badge variant="primary" size="sm">{t("common:entityType.brand", { defaultValue: "Marka" })}</Badge>
          </div>
          <div className="flex items-center justify-between mt-3">
            <div className="flex items-center gap-2">
              <StarRating rating={average_rating || 0} size="sm" />
              <span className="text-sm font-medium text-bilinc-text">{(average_rating || 0).toFixed(1)}</span>
            </div>
            <span className="text-xs text-bilinc-text-tertiary">{t("business:reviewCount", { count: total_reviews || 0 })}</span>
          </div>
        </div>
      </div>
    </Link>
  );
}
