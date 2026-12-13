// Attribution parsing for storefront photos.
//
// Layer-A (Panoramax discovery, mobile/py/panoramax_discovery.build_attribution)
// writes a single `attribution` TEXT column in the canonical format:
//
//   "<author>, <label> — Panoramax (<image page url>)"
//   e.g. "geovelo, CC-BY-SA 4.0 — Panoramax (https://api.panoramax.xyz/…&pic=a)"
//
// Labels come from panoramax_images._LICENSE_LABELS: "CC-BY-SA 4.0" (hyphenated),
// "CC-BY 4.0", "Licence Ouverte / Etalab 2.0" (multi-word). CC-BY-SA is a
// MANDATORY-attribution license, so the credit MUST render visibly. This splits
// the string into its parts so the UI can link the license deed + source page,
// but ALWAYS keeps `raw`, so an unexpected shape still surfaces the full credit.
// User/owner photos carry no attribution (null) and never reach here.

export interface ParsedLicense {
  label: string;
  /** Deed/licence page, or null when the label isn't a license we can link. */
  url: string | null;
}

export interface ParsedAttribution {
  /** The original string — the legal fallback; render this if parts are empty. */
  raw: string;
  /** Credited author/holder (text before the license), or the whole string. */
  author: string | null;
  license: ParsedLicense | null;
  /** Source label + (optional) per-image page link. */
  source: { label: string; url: string | null } | null;
}

// Creative Commons deed URL for a "CC[- ]BY[-SA] <ver>" label; the multi-word
// Etalab label maps to its own page. Returns null for anything unrecognised
// (label still shown as plain text). Handles both A's hyphenated "CC-BY-SA 4.0"
// and the spaced "CC BY-SA 4.0" spelling.
export function licenseUrl(label: string): string | null {
  const s = label.trim().toLowerCase();
  const cc = s.match(/^cc[-\s]by((?:-(?:sa|nc|nd))*)\s+(\d(?:\.\d)?)/);
  if (cc) return `https://creativecommons.org/licenses/by${cc[1]}/${cc[2]}/`;
  if (/etalab[-\s]?\d/.test(s)) {
    return "https://www.etalab.gouv.fr/licence-ouverte-open-licence";
  }
  return null;
}

// Trailing "(https://…)" — the per-image source page. Greedy so a URL that
// itself contains ")" (e.g. …/pic(2)) is captured up to the final ")".
const URL_RE = /\((https?:\/\/\S+)\)\s*$/;
// " — " author/source separator. Matched RIGHTMOST (below) so a spaced dash
// inside the author (e.g. "Jean - Pierre") doesn't hijack the split.
const SEP_RE = /\s[—–-]\s/g;

export function parseAttribution(
  raw: string | null | undefined,
): ParsedAttribution | null {
  if (!raw || !raw.trim()) return null;
  const text = raw.trim();

  // Pull the trailing (url) off first, if present.
  let sourceUrl: string | null = null;
  let rest = text;
  const urlMatch = text.match(URL_RE);
  if (urlMatch) {
    sourceUrl = urlMatch[1];
    rest = text.slice(0, urlMatch.index).trim();
  }

  // The license/source split only exists in the contract shape, marked by the
  // " — " separator (A always emits the source LAST, so use the rightmost one).
  // Without it, treat the whole thing as a bare author credit — don't mis-split
  // a comma'd free-text string.
  const seps = [...rest.matchAll(SEP_RE)];
  const dash = seps.length ? seps[seps.length - 1] : null;
  if (!dash) {
    return { raw: text, author: rest || null, license: null, source: sourceUrl ? { label: "", url: sourceUrl } : null };
  }

  const left = rest.slice(0, dash.index).trim();
  const sourceLabel = rest.slice(dash.index! + dash[0].length).trim() || null;

  // Author is before the first ", "; the license label is the remainder (may be
  // multi-word, e.g. "Licence Ouverte / Etalab 2.0").
  let author: string | null = left || null;
  let license: ParsedLicense | null = null;
  const comma = left.indexOf(", ");
  if (comma !== -1) {
    author = left.slice(0, comma).trim() || null;
    const label = left.slice(comma + 2).trim();
    if (label) license = { label, url: licenseUrl(label) };
  }

  const source =
    sourceLabel || sourceUrl ? { label: sourceLabel ?? "", url: sourceUrl } : null;

  return { raw: text, author, license, source };
}
