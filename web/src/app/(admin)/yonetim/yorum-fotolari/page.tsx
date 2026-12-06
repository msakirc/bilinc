"use client";

import { useEffect, useState, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { DatabaseService } from "@/lib/database";
import { useFormat } from "@/i18n/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { Badge } from "@/components/ui/Badge";
import { buttonClasses } from "@/components/ui/buttonVariants";
import { useToast } from "@/components/ui/Toast";

const PAGE_SIZE = 50;

interface PendingReviewPhoto {
  id: string;
  review_id: string;
  url: string;
  source: string;
  status: string;
  created_at: string;
  review?: { id: string; listing_id: string; listings?: { id: string; name: string } | null } | null;
}

// Admin queue for pending review photos — the user UGC that review_photo_moderation.sql
// holds at status='pending' (fail-closed). Approve flips to 'active' (public), Reject to
// 'rejected' (+ storage purge), via the is_admin-guarded decide_review_photo RPC. Mirrors
// the /yonetim/fotolar storefront-photo queue.
export default function AdminReviewPhotosPage() {
  const { t } = useTranslation();
  const { formatDate } = useFormat();
  const toast = useToast();
  const [photos, setPhotos] = useState<PendingReviewPhoto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);

  const fetchPhotos = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const data = (await DatabaseService.getPendingReviewPhotos(PAGE_SIZE, page * PAGE_SIZE)) as unknown as PendingReviewPhoto[];
      setPhotos(data);
      setHasMore(data.length === PAGE_SIZE);
    } catch (err) {
      // A moderation queue must not render a fetch failure as "all clear" —
      // surface it distinctly so pending items aren't silently missed.
      console.error("Failed to fetch pending review photos:", err);
      setPhotos([]);
      setLoadError(true);
      toast.error(t("admin:toast.error"));
    } finally {
      setLoading(false);
    }
  }, [page, toast, t]);

  useEffect(() => { fetchPhotos(); }, [fetchPhotos]);

  const decide = async (photo: PendingReviewPhoto, status: "active" | "rejected") => {
    if (busy.has(photo.id)) return; // guard against double-submit
    setBusy((prev) => new Set(prev).add(photo.id));
    try {
      await DatabaseService.decideReviewPhoto({ id: photo.id, url: photo.url }, status);
      setPhotos((prev) => prev.filter((p) => p.id !== photo.id));
      window.dispatchEvent(new Event("bilinc:admin-counts-changed"));
      toast.success(t("admin:toast.saved"));
    } catch (err) {
      console.error("Failed to decide review photo:", err);
      toast.error(t("admin:toast.error"));
    } finally {
      setBusy((prev) => { const next = new Set(prev); next.delete(photo.id); return next; });
    }
  };

  return (
    <div>
      <PageHeader title={t("admin:reviewPhotos.title")} subtitle={t("admin:reviewPhotos.subtitle")} />

      {loading ? (
        <div className="flex justify-center py-12">
          <div className="w-8 h-8 border-2 border-bilinc-primary border-t-transparent rounded-full animate-spin" />
        </div>
      ) : loadError ? (
        <div data-testid="admin-review-photos-error" className="flex flex-col items-center gap-3 py-12">
          <EmptyState icon="list" title={t("admin:reviewPhotos.loadError")} />
          <button onClick={() => fetchPhotos()} className={buttonClasses("outline", "sm")}>
            {t("admin:reviewPhotos.retry")}
          </button>
        </div>
      ) : photos.length === 0 ? (
        <div data-testid="admin-review-photos-empty">
          <EmptyState icon="list" title={t("admin:reviewPhotos.empty")} />
        </div>
      ) : (
        <>
          <div data-testid="admin-review-photos-grid" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {photos.map((photo) => {
              const listing = photo.review?.listings;
              return (
                <div
                  key={photo.id}
                  data-testid={`admin-review-photo-card-${photo.id}`}
                  className="rounded-lg border border-bilinc-border bg-bilinc-surface overflow-hidden flex flex-col"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.url}
                    alt={listing?.name || t("admin:reviewPhotos.altFallback")}
                    className="w-full aspect-video object-cover bg-bilinc-surface-secondary"
                    loading="lazy"
                  />
                  <div className="p-3 flex flex-col gap-2 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <a
                        href={listing ? `/isletme/${listing.id}` : "#"}
                        className="text-sm font-medium text-bilinc-text hover:underline truncate"
                      >
                        {listing?.name || t("admin:reviewPhotos.unknownListing")}
                      </a>
                      <Badge variant="default">{t("common:photoSource." + photo.source, { defaultValue: photo.source })}</Badge>
                    </div>
                    <p className="text-xs text-bilinc-text-secondary">{formatDate(photo.created_at)}</p>
                    <div className="flex gap-2 mt-auto pt-1">
                      <button
                        data-testid={`admin-review-photo-approve-${photo.id}`}
                        onClick={() => decide(photo, "active")}
                        disabled={busy.has(photo.id)}
                        className={buttonClasses("primary", "sm")}
                      >
                        {t("admin:reviewPhotos.approve")}
                      </button>
                      <button
                        data-testid={`admin-review-photo-reject-${photo.id}`}
                        onClick={() => decide(photo, "rejected")}
                        disabled={busy.has(photo.id)}
                        className={buttonClasses("outline", "sm")}
                      >
                        {t("admin:reviewPhotos.reject")}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-between mt-4">
            <p className="text-sm text-bilinc-text-secondary">{t("admin:pagination.page", { page: page + 1 })}</p>
            <div className="flex gap-2">
              <button
                data-testid="admin-review-page-prev"
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                disabled={page === 0}
                className={buttonClasses("outline", "sm")}
              >
                {t("admin:pagination.previous")}
              </button>
              <button
                data-testid="admin-review-page-next"
                onClick={() => setPage((p) => p + 1)}
                disabled={!hasMore}
                className={buttonClasses("outline", "sm")}
              >
                {t("admin:pagination.next")}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
