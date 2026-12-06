"use client";

import { useState, useEffect, useRef, useMemo, Suspense } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { DatabaseService } from "@/lib/database";
import { isContributionLocked, isLockError } from "@/lib/contributions";
import { StarRating } from "@/components/ui/StarRating";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { Container } from "@/components/ui/Container";
import { buttonClasses } from "@/components/ui/buttonVariants";
import { Spinner } from "@/components/ui/Spinner";
import { useAuthStore } from "@/store/auth";
import { useTranslation } from "react-i18next";
import type { Listing } from "@/lib/types";

const MAX_MEDIA = 5;

function WriteReviewForm() {
  const { t } = useTranslation();
  const params = useParams<{ id: string }>();
  const id = params.id;
  const searchParams = useSearchParams();
  const editId = searchParams.get("reviewId");
  const isEditing = !!editId;
  const router = useRouter();
  const { user, initialized, initialize } = useAuthStore();

  const [listing, setListing] = useState<Listing | null>(null);
  const [rating, setRating] = useState(0);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [error, setError] = useState("");
  const [locked, setLocked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  // Photos (create + edit). newFiles = just-picked local files; existingPhotos =
  // already-uploaded rows (edit); removedPhotoIds = existing ones marked for delete.
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [existingPhotos, setExistingPhotos] = useState<{ id: string; url: string }[]>([]);
  const [removedPhotoIds, setRemovedPhotoIds] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const remainingExisting = existingPhotos.filter((p) => !removedPhotoIds.includes(p.id));
  const totalPhotoCount = remainingExisting.length + newFiles.length;
  // Object URLs for local previews; revoked on change/unmount to avoid leaks.
  const newPreviews = useMemo(() => newFiles.map((f) => URL.createObjectURL(f)), [newFiles]);
  useEffect(() => () => { newPreviews.forEach((u) => URL.revokeObjectURL(u)); }, [newPreviews]);
  // Prefill exactly once — the effect below lists `t` (for error strings), whose
  // identity flips on a language toggle; without this guard a mid-edit toggle
  // would re-fetch and clobber the user's unsaved field values.
  const prefilled = useRef(false);

  useEffect(() => {
    initialize();
  }, [initialize]);

  useEffect(() => {
    if (initialized && !user) {
      router.replace("/giris");
    }
  }, [initialized, user, router]);

  useEffect(() => {
    if (!id) return;
    DatabaseService.getListing(id)
      .then(setListing)
      .catch(() => {});
  }, [id]);

  // Edit mode: prefill from the existing review; re-check the edit-lock on load.
  useEffect(() => {
    if (!editId) { setLoading(false); return; }
    if (prefilled.current) return;
    prefilled.current = true;
    DatabaseService.getReview(editId)
      .then((r) => {
        if (!r) { setLocked(true); setError(t("review:error.genericWeb")); return; }
        setRating(r.rating ?? 0);
        setTitle(r.title ?? "");
        setContent(r.content ?? "");
        if (isContributionLocked({ type: "review", review_votes: r.review_votes })) {
          setLocked(true);
          setError(t("review:error.locked"));
        }
      })
      .catch(() => setError(t("review:error.genericWeb")))
      .finally(() => setLoading(false));
  }, [editId, t]);

  // Edit mode: load the review's already-uploaded photos so they can be kept/removed.
  useEffect(() => {
    if (!editId) return;
    DatabaseService.getReviewPhotos(editId).then(setExistingPhotos).catch(() => {});
  }, [editId]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (rating === 0) { setError(t("review:validation.selectRating")); return; }
    if (content.trim().length < 10) { setError(t("review:validation.minLength")); return; }

    setSubmitting(true);
    try {
      if (isEditing && editId) {
        await DatabaseService.updateReview(editId, {
          rating,
          // null (not undefined) so clearing the title actually clears the column.
          title: title.trim() || null,
          content: content.trim(),
        });
        // Photo diff: drop the removed ones, append newly picked after the survivors
        // so sort_order stays contiguous. Deletes are best-effort (don't block save).
        for (const pid of removedPhotoIds) {
          const photo = existingPhotos.find((p) => p.id === pid);
          if (photo) {
            try { await DatabaseService.deleteReviewPhoto(photo); }
            catch (err) { console.error("Delete review photo failed:", err); }
          }
        }
        if (newFiles.length > 0) {
          await DatabaseService.uploadReviewPhotos(editId, newFiles, remainingExisting.length);
        }
        router.push("/aktivite");
      } else {
        const created = await DatabaseService.submitReview({
          listingId: id,
          rating,
          title: title.trim() || undefined,
          content: content.trim(),
        });
        if (newFiles.length > 0 && created?.id) {
          await DatabaseService.uploadReviewPhotos(created.id, newFiles);
        }
        router.push(`/isletme/${id}`);
      }
    } catch (err: unknown) {
      if (isLockError(err)) {
        setLocked(true);
        setError(t("review:error.locked"));
      } else {
        setError(err instanceof Error ? err.message : t("review:error.genericWeb"));
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (!initialized || loading) return <LoadingSpinner message={t("common:status.loading")} />;
  if (!user) return null;

  return (
    <Container>
      <div className="max-w-2xl mx-auto py-8 md:py-10">
        <h1 className="font-serif text-2xl md:text-3xl font-semibold tracking-tight text-bilinc-text">
          {isEditing ? t("review:editTitle") : t("review:title")}
        </h1>
        {listing && (
          <p className="mt-1 text-sm text-bilinc-text-tertiary">{listing.name}</p>
        )}

        <form onSubmit={handleSubmit} className="mt-6 bg-bilinc-surface border border-bilinc-border rounded-2xl p-6 md:p-8 space-y-6">
          {/* Rating */}
          <div>
            <label className="block text-sm font-medium text-bilinc-text mb-2">{t("review:ratingLabelWeb")}</label>
            <StarRating rating={rating} size="lg" interactive onChange={setRating} />
            {rating > 0 && <span className="text-sm text-bilinc-text-tertiary ml-2">{rating}/5</span>}
          </div>

          {/* Title */}
          <div>
            <label htmlFor="review-title" className="block text-sm font-medium text-bilinc-text mb-2">{t("review:titleField.label")}</label>
            <input
              id="review-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-xl border border-bilinc-border bg-bilinc-input px-4 py-3 text-bilinc-text placeholder:text-bilinc-text-tertiary focus:outline-none focus:ring-2 focus:ring-bilinc-primary/30"
              placeholder={t("review:titleField.placeholder")}
            />
          </div>

          {/* Content */}
          <div>
            <label htmlFor="review-content" className="block text-sm font-medium text-bilinc-text mb-2">{t("review:content.labelWeb")}</label>
            <textarea
              id="review-content"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={5}
              className="w-full rounded-xl border border-bilinc-border bg-bilinc-input px-4 py-3 text-bilinc-text placeholder:text-bilinc-text-tertiary focus:outline-none focus:ring-2 focus:ring-bilinc-primary/30 resize-none"
              placeholder={t("review:content.placeholderWeb")}
            />
            <p className="text-xs text-bilinc-text-tertiary mt-1">{t("review:content.charCount", { count: content.length })}</p>
          </div>

          {/* Photos — add on create AND edit; edit can also remove existing */}
          <div>
            <label className="block text-sm font-medium text-bilinc-text mb-2">{t("review:media.title")}</label>
            <p className="text-xs text-bilinc-text-tertiary mb-3">{t("review:media.subtitle", { max: MAX_MEDIA, count: totalPhotoCount })}</p>
            <div className="flex flex-wrap gap-3">
              {/* already-uploaded (edit) — remove marks for deletion on save */}
              {remainingExisting.map((photo, i) => (
                <div key={photo.id} className="relative h-20 w-20 rounded-xl overflow-hidden border border-bilinc-border">
                  {/* user-supplied URL: plain img (matches ProfileClient); next/image needs remote config */}
                  <img src={photo.url} alt={t("review:media.alt", { n: i + 1 })} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                  <button
                    type="button"
                    data-testid={`review-remove-existing-${photo.id}`}
                    aria-label={t("review:media.remove")}
                    onClick={() => setRemovedPhotoIds((prev) => [...prev, photo.id])}
                    className="absolute top-1 right-1 grid h-6 w-6 place-items-center rounded-full bg-black/60 text-white hover:bg-black/80"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
                  </button>
                </div>
              ))}

              {/* newly picked local files */}
              {newPreviews.map((src, index) => (
                <div key={`new-${index}`} className="relative h-20 w-20 rounded-xl overflow-hidden border border-bilinc-border">
                  <img src={src} alt={t("review:media.alt", { n: remainingExisting.length + index + 1 })} decoding="async" className="h-full w-full object-cover" />
                  <button
                    type="button"
                    data-testid={`review-remove-new-${index}`}
                    aria-label={t("review:media.remove")}
                    onClick={() => setNewFiles((prev) => prev.filter((_, i) => i !== index))}
                    className="absolute top-1 right-1 grid h-6 w-6 place-items-center rounded-full bg-black/60 text-white hover:bg-black/80"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
                  </button>
                </div>
              ))}

              {totalPhotoCount < MAX_MEDIA && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="grid h-20 w-20 place-items-center gap-1 rounded-xl border border-dashed border-bilinc-border text-bilinc-text-tertiary hover:border-bilinc-primary hover:text-bilinc-primary transition-colors"
                >
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z" /><circle cx="12" cy="13" r="3" /></svg>
                  <span className="text-[11px] leading-none">{t("review:media.add")}</span>
                </button>
              )}
            </div>
            <input
              ref={fileInputRef}
              data-testid="review-photo-input"
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? []);
                if (picked.length > 0) {
                  const room = Math.max(0, MAX_MEDIA - remainingExisting.length);
                  setNewFiles((prev) => [...prev, ...picked].slice(0, room));
                }
                e.target.value = "";
              }}
            />
          </div>

          {error && <p role="alert" className="text-sm text-bilinc-disputed">{error}</p>}

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={() => router.back()}
              className={buttonClasses("outline", "md")}
            >
              {t("common:actions.cancel")}
            </button>
            <button
              type="submit"
              disabled={submitting || locked}
              className={buttonClasses("primary", "lg") + " flex-1"}
            >
              {submitting && <Spinner />}
              {isEditing
                ? (submitting ? t("review:update.submitting") : t("review:update.submit"))
                : (submitting ? t("review:submitting") : t("review:submitWeb"))}
            </button>
          </div>
        </form>
      </div>
    </Container>
  );
}

export default function WriteReviewPage() {
  return (
    <Suspense fallback={<LoadingSpinner />}>
      <WriteReviewForm />
    </Suspense>
  );
}
