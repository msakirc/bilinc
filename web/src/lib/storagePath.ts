// Public Supabase Storage URLs look like `.../object/public/<bucket>/<path>`.
// Recover the in-bucket <path> — used both for storage.remove() and as the R2
// object key on rehost. Returns null for a URL that isn't in this bucket (e.g. an
// external Panoramax/Commons hotlink), which the caller treats as "no rehost".
export function storagePathFromPublicUrl(url: string, bucket: string): string | null {
  const marker = `/object/public/${bucket}/`;
  const i = url.indexOf(marker);
  return i >= 0 ? decodeURIComponent(url.slice(i + marker.length)) : null;
}
