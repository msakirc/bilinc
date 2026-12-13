import type { ReactNode } from "react";

// Resolve a coarse "what is this place" bucket from a free-form category hint
// (the catalog slug `ov-<token>-...` on card lists, or `category_slug` on search
// results) and render a matching icon. The Overture vocabulary has hundreds of
// values, so we keyword-bucket them into ~12 icons and fall back to an entity-
// type icon — never nothing. Used by the no-photo placeholder (Thumbnail) so a
// card reads as its category, not a blank box.

export type CategoryBucketKey =
  | "food"
  | "lodging"
  | "health"
  | "education"
  | "worship"
  | "culture"
  | "finance"
  | "fuel"
  | "shop"
  | "realestate"
  | "civic"
  | "nature"
  | "business"
  | "product"
  | "brand"
  | "generic";

// Fold Turkish diacritics to ASCII and drop everything non-alphabetic, so the
// hint (catalog slug + the display name) matches the keyword lists regardless of
// case/diacritics. "Kaymakamlık" → "kaymakamlik".
function foldTr(s: string): string {
  return s
    .replace(/[ıİ]/g, "i")
    .replace(/[şŞ]/g, "s")
    .replace(/[ğĞ]/g, "g")
    .replace(/[çÇ]/g, "c")
    .replace(/[öÖ]/g, "o")
    .replace(/[üÜ]/g, "u")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
}

// Order matters: first keyword hit wins, so put specific buckets before broad
// ones. Keywords (EN Overture tokens + TR, both diacritic-folded) are matched as
// substrings of the folded hint, so "fastfoodrestaurant" → food and
// "Bozyaka Kaymakamlık" → civic. Keep keywords space-free (folding strips
// spaces) and avoid short ambiguous ones — they collide with compound words
// ("pub"⊂public, "bar"⊂barber, bare "oto"⊂otomobil). Nature precedes civic so
// "Kaymakamlık Parkı" reads as a park, not the office it's named after.
const BUCKETS: { key: CategoryBucketKey; kw: string[] }[] = [
  { key: "food", kw: ["restaurant", "cafe", "coffee", "bakery", "tavern", "nightclub", "food", "steak", "pizza", "kitchen", "eatery", "bistro", "grill", "dining", "cheese", "butcher", "patisser", "speakeasy", "dessert", "icecream", "winery", "brewery", "diner", "lokanta", "restoran", "kafe", "firin", "pastane", "kebap", "doner", "pideci", "kofteci", "simitci", "pizzaci", "meyhane", "ocakbasi", "borek", "cigkofte"] },
  { key: "lodging", kw: ["hotel", "hostel", "motel", "accommodation", "guesthouse", "resort", "lodging", "camp", "otel", "pansiyon", "konaklama", "tatilkoyu", "apart"] },
  { key: "health", kw: ["hospital", "clinic", "doctor", "dentist", "dental", "medical", "health", "pharmac", "veterinar", "hastane", "eczane", "klinik", "poliklinik", "saglik", "dishekimi", "tipmerkezi", "veteriner"] },
  { key: "education", kw: ["school", "university", "college", "academy", "kindergarten", "education", "library", "institute", "okul", "ilkokul", "ortaokul", "lise", "universite", "anaokulu", "kres", "kolej", "akademi", "kutuphane", "dershane", "fakulte", "egitim"] },
  { key: "worship", kw: ["mosque", "church", "temple", "synagogue", "religio", "monaster", "convent", "shrine", "worship", "cemetery", "cami", "camii", "kilise", "sinagog", "mescit", "tekke", "turbe", "mezarlik"] },
  { key: "culture", kw: ["museum", "gallery", "theater", "theatre", "cinema", "cultural", "attraction", "event", "entertain", "stadium", "zoo", "aquarium", "tourist", "artcenter", "artgallery", "muze", "tiyatro", "sinema", "sanatmerkezi", "galeri", "kulturmerkezi", "kongre", "fuar", "stadyum", "hayvanat"] },
  { key: "finance", kw: ["bank", "finance", "insurance", "currencyexchange", "accounting", "banka", "bankasi", "sigorta", "doviz", "muhasebe"] },
  { key: "fuel", kw: ["gas", "fuel", "petrol", "parking", "garage", "carrental", "automotive", "carwash", "carrepair", "trainstation", "busstation", "subway", "airport", "ferry", "fillingstation", "benzin", "akaryakit", "istasyon", "otopark", "otogar", "havalimani", "havaalani", "trenistasyonu", "otosanayi"] },
  { key: "shop", kw: ["store", "shop", "market", "grocery", "mall", "shopping", "retail", "boutique", "convenience", "bookstore", "clothing", "electronics", "furniture", "hardware", "florist", "jewel", "magaza", "avm", "alisveris", "bakkal", "manav", "kirtasiye", "giyim", "mobilya", "kuyumcu", "nalbur", "supermarket", "carsi"] },
  { key: "realestate", kw: ["realestate", "property", "storage", "warehouse", "coworking", "apartment", "emlak", "gayrimenkul", "depo", "ambar", "ishani", "residence", "konut"] },
  { key: "nature", kw: ["park", "mountain", "forest", "lake", "river", "beach", "garden", "trail", "nature", "fountain", "plaza", "square", "waterfall", "valley", "island", "hill", "spring", "bahce", "orman", "sahil", "plaj", "mesire", "piknik", "koru", "meydan", "cesme", "tepe"] },
  { key: "civic", kw: ["government", "townhall", "cityhall", "municipal", "police", "court", "embassy", "association", "political", "fire", "postoffice", "prison", "military", "kaymakam", "belediye", "valilik", "muhtarlik", "adliye", "mahkeme", "karakol", "jandarma", "emniyet", "postane", "itfaiye", "bakanlik", "nufusmudurlugu"] },
];

export function resolveCategoryBucket(hint?: string, entityType?: string): CategoryBucketKey {
  const h = foldTr(hint ?? "");
  if (h) {
    for (const b of BUCKETS) {
      if (b.kw.some((k) => h.includes(k))) return b.key;
    }
  }
  if (entityType === "product") return "product";
  if (entityType === "brand") return "brand";
  if (entityType === "business") return "business";
  return "generic";
}

// Buckets that name a real category (vs the entity-type fallbacks). Only these
// earn a label chip on a card — "İşletme"/"Ürün" would just echo the entity
// badge already shown beside the name.
const NAMED_BUCKETS = new Set<CategoryBucketKey>([
  "food", "lodging", "health", "education", "worship", "culture",
  "finance", "fuel", "shop", "realestate", "civic", "nature",
]);

/**
 * i18n key (`common:categoryBucket.<key>`) for a card's category label, derived
 * from the same hint the placeholder icon uses (catalog slug + display name).
 * Returns null when the bucket is an entity-type fallback — there's no category
 * worth labelling beyond the entity badge. Lets search cards show "Çorbacı →
 * Yeme-İçme", "Kaymakamlık → Resmî Kurum" even though the live index returns no
 * joined category name.
 */
export function categoryBucketLabelKey(hint?: string, entityType?: string): string | null {
  const key = resolveCategoryBucket(hint, entityType);
  return NAMED_BUCKETS.has(key) ? `common:categoryBucket.${key}` : null;
}

// Stroke icons (viewBox 0 0 24 24), matching the app's outline icon style.
const ICONS: Record<CategoryBucketKey, ReactNode> = {
  food: <><path d="M4 12h16a8 8 0 01-16 0z" /><path d="M9 4c-.5 1 .5 2 0 3M13 4c-.5 1 .5 2 0 3" /></>,
  lodging: <path d="M2 17v-4a2 2 0 012-2h16a2 2 0 012 2v4M2 17h20M4 11V8M8 11V9a1 1 0 011-1h3a1 1 0 011 1v2" />,
  health: <path d="M10 4h4v6h6v4h-6v6h-4v-6H4v-4h6z" />,
  education: <><path d="M12 5L2 9l10 4 10-4-10-4z" /><path d="M6 11.5V16c0 1 2.7 2 6 2s6-1 6-2v-4.5" /></>,
  worship: <><path d="M5 20V12a7 7 0 0114 0v8" /><path d="M12 3v3M4 20h16M9 20v-4a3 3 0 016 0v4" /></>,
  culture: <path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2L12 3z" />,
  finance: <><circle cx="12" cy="12" r="9" /><path d="M12 7v10M9.5 9.5a2.5 2 0 015 0c0 2.2-5 1.3-5 4a2.5 2 0 005 0" /></>,
  fuel: <path d="M4 21V5a2 2 0 012-2h5a2 2 0 012 2v16M3 21h12M13 10h3a2 2 0 012 2v4a2 2 0 004 0V9l-3-3M7 8h3" />,
  shop: <><path d="M6 8h12l-1 12H7L6 8z" /><path d="M9 8V6a3 3 0 016 0v2" /></>,
  realestate: <><circle cx="8" cy="8" r="4" /><path d="M11 11l8 8M16 16l2-2M18 18l2-2" /></>,
  civic: <path d="M4 9l8-5 8 5M5 9v9M9 9v9M15 9v9M19 9v9M3 21h18" />,
  nature: <><path d="M3 19l6-9 3.5 5L15 12l6 7H3z" /><circle cx="17" cy="7" r="2" /></>,
  business: <path d="M4 9l1-4h14l1 4M4 9a2 2 0 004 0 2 2 0 004 0 2 2 0 004 0 2 2 0 004 0M5 9v11h14V9M9 20v-5h6v5" />,
  product: <><path d="M21 8l-9-5-9 5 9 5 9-5z" /><path d="M3 8v8l9 5 9-5V8M12 13v8" /></>,
  brand: <><path d="M3 11V4h7l10 10-7 7L3 11z" /><circle cx="7.5" cy="7.5" r="1.2" /></>,
  generic: <><path d="M12 21s7-6.5 7-12a7 7 0 10-14 0c0 5.5 7 12 7 12z" /><circle cx="12" cy="9" r="2.5" /></>,
};

export function CategoryIcon({
  hint,
  entityType,
  className = "h-10 w-10",
}: {
  hint?: string;
  entityType?: string;
  className?: string;
}) {
  const key = resolveCategoryBucket(hint, entityType);
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {ICONS[key]}
    </svg>
  );
}
