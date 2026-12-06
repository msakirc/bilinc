import type { ListingPhoto } from "./types";

export interface HeroPhoto {
  /** listing_photos row id (for the per-photo takedown report); null for the
   *  DynamoDB serving fallback, which has no row to report. */
  id: string | null;
  url: string;
  /** Credit string when the source requires attribution; null otherwise. */
  attribution: string | null;
}

// Choose the storefront hero image. A `listing_photos` row (Panoramax / user /
// owner, already status-gated to 'active' by the caller/RLS) always wins over the
// DynamoDB serving `primary_photo_url` fallback (OFF/Commons catalog import),
// because the row carries the correct per-image attribution. Within the rows,
// the is_primary one wins, else the first. Returns null when nothing is available.
export function pickHeroPhoto(
  photos: ListingPhoto[],
  fallbackUrl: string | undefined,
): HeroPhoto | null {
  if (photos.length > 0) {
    const chosen = photos.find((p) => p.is_primary) ?? photos[0];
    return { id: chosen.id, url: chosen.url, attribution: chosen.attribution ?? null };
  }
  if (fallbackUrl) return { id: null, url: fallbackUrl, attribution: null };
  return null;
}

export interface HeroView {
  /** The image to show (undefined → render the placeholder). */
  url: string | undefined;
  /** CC-BY-SA credit — null after a fallback (the serving image is not a row). */
  attribution: string | null;
  /** listing_photos row id for the takedown report — null after a fallback. */
  reportId: string | null;
  /** Whether onError should try the serving url before giving up to placeholder. */
  canFallback: boolean;
}

// Resolves what the hero should render, given the chosen photo, the DynamoDB
// serving fallback url, and whether we've already fallen back. The invariant this
// enforces: once we fall back to the serving image, the CC-BY-SA attribution AND
// the per-photo takedown control MUST disappear — the serving image is not a
// listing_photos row, so showing a row credit or a report pointing at a dead row
// id would be wrong (legal + moderation correctness). One-way ratchet: the caller
// flips `fellBack` true on error only when `canFallback`, so it can never loop.
export function heroView(
  hero: HeroPhoto | null,
  servingUrl: string | undefined,
  fellBack: boolean,
): HeroView {
  if (fellBack) {
    return { url: servingUrl, attribution: null, reportId: null, canFallback: false };
  }
  return {
    url: hero?.url,
    attribution: hero?.attribution ?? null,
    reportId: hero?.id ?? null,
    canFallback: !!(hero?.id && servingUrl && servingUrl !== hero.url),
  };
}
