// Attribution parsing for storefront photos (mirror of web/src/lib/attribution.ts;
// no shared runtime between the apps, so the logic is duplicated + tested twice).
//
// Layer-A (mobile/py/panoramax_discovery.build_attribution) writes a single
// `attribution` TEXT column in the canonical format:
//
//   "<author>, <label> — Panoramax (<image page url>)"
//   e.g. "geovelo, CC-BY-SA 4.0 — Panoramax (https://api.panoramax.xyz/…&pic=a)"
//
// Labels come from panoramax_images._LICENSE_LABELS: "CC-BY-SA 4.0" (hyphenated),
// "CC-BY 4.0", "Licence Ouverte / Etalab 2.0". CC-BY-SA is a MANDATORY-attribution
// license, so the credit MUST render visibly. This splits the string into parts so
// the UI can link the license deed + source page, but ALWAYS keeps `raw`.

export interface ParsedLicense {
	label: string;
	/** Deed/licence page, or null when the label isn't a license we can link. */
	url: string | null;
}

export interface ParsedAttribution {
	/** The original string — the legal fallback; render this if parts are empty. */
	raw: string;
	author: string | null;
	license: ParsedLicense | null;
	source: { label: string; url: string | null } | null;
}

export function licenseUrl(label: string): string | null {
	const s = label.trim().toLowerCase();
	const cc = s.match(/^cc[-\s]by((?:-(?:sa|nc|nd))*)\s+(\d(?:\.\d)?)/);
	if (cc) return `https://creativecommons.org/licenses/by${cc[1]}/${cc[2]}/`;
	if (/etalab[-\s]?\d/.test(s)) {
		return 'https://www.etalab.gouv.fr/licence-ouverte-open-licence';
	}
	return null;
}

// Greedy so a URL that itself contains ")" (…/pic(2)) is captured to the final ")".
const URL_RE = /\((https?:\/\/\S+)\)\s*$/;
// " — " separator, matched RIGHTMOST so a spaced dash in the author survives.
const SEP_RE = /\s[—–-]\s/g;

export function parseAttribution(
	raw: string | null | undefined,
): ParsedAttribution | null {
	if (!raw || !raw.trim()) return null;
	const text = raw.trim();

	let sourceUrl: string | null = null;
	let rest = text;
	const urlMatch = text.match(URL_RE);
	if (urlMatch) {
		sourceUrl = urlMatch[1];
		rest = text.slice(0, urlMatch.index).trim();
	}

	const seps = [...rest.matchAll(SEP_RE)];
	const dash = seps.length ? seps[seps.length - 1] : null;
	if (!dash) {
		return {
			raw: text,
			author: rest || null,
			license: null,
			source: sourceUrl ? { label: '', url: sourceUrl } : null,
		};
	}

	const left = rest.slice(0, dash.index).trim();
	const sourceLabel = rest.slice(dash.index! + dash[0].length).trim() || null;

	let author: string | null = left || null;
	let license: ParsedLicense | null = null;
	const comma = left.indexOf(', ');
	if (comma !== -1) {
		author = left.slice(0, comma).trim() || null;
		const label = left.slice(comma + 2).trim();
		if (label) license = { label, url: licenseUrl(label) };
	}

	const source =
		sourceLabel || sourceUrl ? { label: sourceLabel ?? '', url: sourceUrl } : null;

	return { raw: text, author, license, source };
}
