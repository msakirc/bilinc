"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "@/store/auth";
import { DatabaseService } from "@/lib/database";
import { useToast } from "@/components/ui/Toast";
import type { ListingClaim, ListingPhoto } from "@/lib/types";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { Badge } from "@/components/ui/Badge";
import { buttonClasses } from "@/components/ui/buttonVariants";

const MAX_PHOTOS = 12;
const ACCEPT = "image/webp,image/jpeg";

// Owner-facing storefront photo management. A verified owner (the /panel layout
// already gates this) uploads storefront photos → listing_photos source='owner';
// the source-aware moderation gate leaves a verified owner's uploads at 'active'.
// Owners see every status (active/pending/rejected) via getListingPhotosForOwner
// so a rejected/pending upload is visible to them (public only sees active).
export default function OwnerPhotosPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const { user } = useAuthStore();
  const searchParams = useSearchParams();
  const listingParam = searchParams.get("listing");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [claims, setClaims] = useState<ListingClaim[]>([]);
  const [selectedListing, setSelectedListing] = useState<string>(listingParam || "");
  const [photos, setPhotos] = useState<ListingPhoto[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!user) return;
    loadClaims();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  async function loadClaims() {
    try {
      const data = await DatabaseService.getClaimedListings(user!.id);
      setClaims(data);
      if (listingParam) setSelectedListing(listingParam);
      else if (data.length > 0 && data[0].listing) setSelectedListing(data[0].listing.id);
    } catch (err) {
      console.error("Load claims error:", err);
    }
  }

  const loadPhotos = useCallback(async () => {
    if (!selectedListing) {
      setPhotos([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const data = await DatabaseService.getListingPhotosForOwner(selectedListing);
      setPhotos(data);
    } catch (err) {
      console.error("Load photos error:", err);
      toast.error(t("panel:photos.loadError"));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedListing]);

  useEffect(() => { loadPhotos(); }, [loadPhotos]);

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0 || !selectedListing || !user) return;
    const remaining = MAX_PHOTOS - photos.length;
    if (remaining <= 0) {
      toast.error(t("panel:photos.maxReached", { max: MAX_PHOTOS }));
      return;
    }
    const picked = Array.from(files).slice(0, remaining);
    setUploading(true);
    try {
      await DatabaseService.uploadListingPhotos(selectedListing, picked, user.id, "owner", photos.length);
      await loadPhotos();
      toast.success(t("panel:photos.uploadSuccess"));
    } catch (err) {
      console.error("Upload error:", err);
      toast.error(t("panel:photos.uploadError"));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleDelete(photo: ListingPhoto) {
    if (deleting.has(photo.id)) return; // guard against double-submit
    setDeleting((prev) => new Set(prev).add(photo.id));
    try {
      await DatabaseService.deleteListingPhoto({ id: photo.id, url: photo.url });
      setPhotos((prev) => prev.filter((p) => p.id !== photo.id));
      toast.success(t("panel:photos.deleteSuccess"));
    } catch (err) {
      console.error("Delete error:", err);
      toast.error(t("panel:photos.deleteError"));
    } finally {
      setDeleting((prev) => { const next = new Set(prev); next.delete(photo.id); return next; });
    }
  }

  const statusVariant = (s: string) =>
    s === "active" ? "verified" : s === "rejected" ? "disputed" : "pending";

  return (
    <div>
      <PageHeader title={t("panel:photos.title")} subtitle={t("panel:photos.subtitle")} />

      {/* Listing selector */}
      {claims.length > 1 && (
        <div className="mb-6">
          <select
            data-testid="owner-photos-listing-select"
            value={selectedListing}
            onChange={(e) => setSelectedListing(e.target.value)}
            className="w-full sm:w-auto rounded-xl border border-bilinc-border bg-bilinc-input px-4 py-3 text-bilinc-text focus:outline-none focus:ring-2 focus:ring-bilinc-primary/30"
          >
            {claims.map((claim) => (
              <option key={claim.id} value={claim.listing?.id || ""}>
                {claim.listing?.name || t("common:entityType.business")}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Upload control */}
      <div className="mb-6 flex items-center gap-3">
        <input
          ref={fileInputRef}
          data-testid="owner-photos-input"
          type="file"
          accept={ACCEPT}
          multiple
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
        />
        <button
          data-testid="owner-photos-upload"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading || !selectedListing || photos.length >= MAX_PHOTOS}
          className={buttonClasses("primary", "md")}
        >
          {uploading ? t("panel:photos.uploading") : t("panel:photos.addPhotos")}
        </button>
        <span className="text-xs text-bilinc-text-tertiary">{t("panel:photos.counter", { count: photos.length, max: MAX_PHOTOS })}</span>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20">
          <div className="w-8 h-8 border-2 border-bilinc-primary border-t-transparent rounded-full animate-spin" />
        </div>
      ) : photos.length === 0 ? (
        <EmptyState icon="list" title={t("panel:photos.emptyTitle")} subtitle={t("panel:photos.emptySubtitle")} />
      ) : (
        <div data-testid="owner-photos-grid" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {photos.map((photo) => (
            <div
              key={photo.id}
              data-testid={`owner-photo-${photo.id}`}
              className="relative rounded-lg border border-bilinc-border bg-bilinc-surface overflow-hidden group"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo.url} alt="" className="w-full aspect-square object-cover" loading="lazy" />
              <div className="absolute top-2 left-2">
                <Badge variant={statusVariant(photo.status)}>{t("panel:photos.status." + photo.status)}</Badge>
              </div>
              <button
                data-testid={`owner-photo-delete-${photo.id}`}
                onClick={() => handleDelete(photo)}
                disabled={deleting.has(photo.id)}
                aria-label={t("common:actions.delete")}
                className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition disabled:opacity-40"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
