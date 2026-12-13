"use client";

import { useState, type CSSProperties } from "react";
import { CategoryIcon } from "@/lib/categories/categoryIcon";

// Photo-or-placeholder for listing/brand cards (and anywhere a remote image may
// be absent). The catalog (OSM/Overture import) carries no photos, so most cards
// render the placeholder — make it read as intentional, not broken:
//   • a category icon (what the place IS, from its slug/category) as the subject,
//   • a brand-harmonious background tint seeded per entity (so two cafes differ),
//   • the entity's initial as a small corner mark (per-item identity).
//
// Color is driven by a single CSS custom prop (--ph-h, a hue) consumed by the
// `.photo-ph` rule in globals.css, which handles both light and dark themes.

// Curated hues that sit well on the editorial-warm palette (forest/amber on cream):
// forest, teal, cyan-blue, gold, terracotta, olive, violet, rose. A small set
// reads more "designed" than full-spectrum random.
const HUES = [152, 174, 196, 32, 18, 84, 268, 330];

function hueFor(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (Math.imul(h, 31) + seed.charCodeAt(i)) >>> 0;
  return HUES[h % HUES.length];
}

interface ThumbnailProps {
  /** Remote image URL. When absent, the seeded placeholder renders. */
  src?: string;
  /** Display name — feeds the placeholder icon resolver and the img alt. */
  name: string;
  /** Stable color seed (pass the entity id). Falls back to name. */
  seed?: string;
  /** Category hint for the placeholder icon — the catalog slug (`ov-<cat>-...`)
   *  or a category_slug. Resolved to a bucketed icon. */
  category?: string;
  /** business | product | brand — icon fallback when category is unknown. */
  entityType?: string;
  /** How the image fills the slot. Photos: cover; logos: contain. */
  fit?: "cover" | "contain";
  /** Extra classes for the <img> (e.g. hover scale, padding for logos). */
  imgClassName?: string;
  /** Extra classes for the placeholder tile. */
  placeholderClassName?: string;
}

/**
 * Fills its parent (parent owns the aspect box / rounding / overflow). Renders
 * the remote image when present, else a deterministic tinted icon tile.
 */
export function Thumbnail({
  src,
  name,
  seed,
  category,
  entityType,
  fit = "cover",
  imgClassName = "",
  placeholderClassName = "",
}: ThumbnailProps) {
  // Many catalog photo URLs are dead (e.g. hotlink-blocked OpenFoodFacts product
  // images). Without an error fallback the broken <img> renders its `alt` text
  // (the listing name) inside the tile — which reads as garbage next to the name
  // shown beside it. On failure, fall through to the category-icon placeholder.
  const [failed, setFailed] = useState(false);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={name}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className={`h-full w-full object-${fit} ${imgClassName}`}
      />
    );
  }

  const hue = hueFor(seed || name || "?");
  // Resolve the icon from the category hint AND the display name — the live
  // search index doesn't return a category, but the (Turkish) name does ("…
  // Kaymakamlık" → civic, "… Hastanesi" → health), so most cards still get a
  // meaningful icon rather than the generic entity fallback.
  const hint = [category, name].filter(Boolean).join(" ");
  return (
    <div
      aria-hidden
      style={{ "--ph-h": String(hue) } as CSSProperties}
      className={`photo-ph flex h-full w-full select-none items-center justify-center ${placeholderClassName}`}
    >
      <CategoryIcon hint={hint} entityType={entityType} className="h-1/2 max-h-16 w-auto opacity-90" />
    </div>
  );
}
