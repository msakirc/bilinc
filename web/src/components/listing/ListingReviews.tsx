"use client";

import { StarRating } from "@/components/ui/StarRating";
import { VoteButtons } from "@/components/listing/VoteButtons";
import { ReportButton } from "@/components/moderation/ReportButton";
import { useBlockedUsers } from "@/hooks/useBlockedUsers";
import { useTranslation } from "react-i18next";
import { useFormat } from "@/i18n/format";
import type { Review } from "@/lib/types";

interface ListingReviewsProps {
  reviews: Review[];
}

export function ListingReviews({ reviews }: ListingReviewsProps) {
  const { t } = useTranslation();
  const { formatRelativeDate } = useFormat();
  const { blocked, block } = useBlockedUsers();
  const visible = reviews.filter((r) => !blocked.has(r.user_id));
  if (visible.length === 0) return null;

  return (
    <div className="space-y-4">
      {visible.map((review) => (
        <div
          key={review.id}
          className="flex flex-col bg-bilinc-surface border border-bilinc-border rounded-xl p-[18px]"
        >
          <div className="flex items-center gap-3 mb-2">
            <StarRating rating={review.rating} size="sm" />
            {review.title && (
              <span className="font-medium text-[15px] text-bilinc-text">{review.title}</span>
            )}
          </div>
          <p className="text-[15px] text-bilinc-text-secondary">{review.content}</p>
          {review.review_photos && review.review_photos.length > 0 && (
            <div data-testid={`review-photos-${review.id}`} className="mt-3 flex flex-wrap gap-2">
              {review.review_photos.map((photo) => (
                <a
                  key={photo.id}
                  href={photo.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block h-20 w-20 overflow-hidden rounded-lg border border-bilinc-border bg-bilinc-surface-secondary"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.url}
                    alt={t("review:photoAlt")}
                    className="h-full w-full object-cover"
                    loading="lazy"
                  />
                </a>
              ))}
            </div>
          )}
          {review.ownerResponse && (
            <div className="mt-3 border-l-2 border-bilinc-primary pl-3">
              <p className="mb-1 text-[10px] font-bold tracking-wide text-bilinc-primary">{t("business:ownerResponse")}</p>
              <p className="text-[13px] text-bilinc-text-secondary">{review.ownerResponse}</p>
            </div>
          )}
          <div className="mt-3 flex items-center justify-between gap-3 pt-[13px] border-t border-bilinc-border">
            <div className="flex items-center gap-2 text-[13px] text-bilinc-text-tertiary">
              {review.user && (
                <span className="font-medium text-bilinc-text-secondary">
                  {review.user.username}
                  <span className="ml-1 text-bilinc-text-tertiary">
                    · {t("common:credibility." + review.user.credibility_level, { defaultValue: review.user.credibility_level })}
                  </span>
                </span>
              )}
              <span>{formatRelativeDate(review.created_at)}</span>
            </div>
            <div className="flex items-center gap-1">
              <ReportButton
                contentType="review"
                contentId={review.id}
                authorId={review.user_id}
                authorName={review.user?.username}
                onBlocked={block}
              />
              <VoteButtons itemId={review.id} itemType="review" helpfulCount={review.helpful_count} />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
