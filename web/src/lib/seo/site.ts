// Canonical public origin, shared by metadata / sitemap / robots.
//
// `bilinç.net` is an IDN. `new URL("https://bilinç.net")` auto-punycodes the
// host to `https://xn--bilin-2ra.net/`, so `siteUrl()` always emits ASCII URLs
// (safe for sitemap.xml / robots.txt / canonical links) while we keep the
// human-readable form in source.
export const SITE_URL = "https://bilinç.net";
export const SITE_NAME = "Bilinç";

/** Absolute, punycoded URL for a path. `siteUrl("/isletme/1")` → https://xn--bilin-2ra.net/isletme/1 */
export function siteUrl(path = "/"): string {
  return new URL(path, SITE_URL).toString();
}
