// Input clamps for the public, unauthenticated /api/catalog/* routes. These
// routes proxy straight to DynamoDB and the SigV4→Lambda search index, so an
// uncapped `limit`/`offset` (e.g. limit: 100000) or a multi-KB `query` is a
// cost / DoS amplifier. Clamp every caller-supplied value at the route edge.

export const MAX_LIMIT = 50;
export const MAX_OFFSET = 5000;
export const MAX_QUERY_LEN = 100;
export const MAX_FIELD_LEN = 64;

/** Coerce + clamp a page size to [1, MAX_LIMIT], falling back when absent/invalid. */
export function clampLimit(value: unknown, fallback: number): number {
  const n =
    typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : fallback;
  return Math.min(Math.max(n, 1), MAX_LIMIT);
}

/** Coerce + clamp a page offset to [0, MAX_OFFSET]. */
export function clampOffset(value: unknown): number {
  const n =
    typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : 0;
  return Math.min(Math.max(n, 0), MAX_OFFSET);
}

/** Trim a free-text query and cap its length so it can't bloat the FTS request. */
export function capQuery(value: unknown): string {
  return typeof value === "string" ? value.slice(0, MAX_QUERY_LEN) : "";
}

/** Cap a short key-ish field (cityCode, entityType, categorySlug). undefined stays undefined. */
export function capField(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.slice(0, MAX_FIELD_LEN);
  return trimmed.length ? trimmed : undefined;
}
