// Maps a raw `fact_sources.source` scraper id (e.g. "tarim:liste1", "gubis",
// "titck:113", "eu_safety_gate") to an i18n key suffix under `common:factSource`.
// Ministry facts get a real institution attribution; user-reported facts have no
// source row and fall back to username + credibility.
export function factSourceKey(rawSource?: string | null): string | null {
  if (!rawSource) return null;
  const s = rawSource.toLowerCase();
  if (s.startsWith("demo")) return "demo"; // fictional demo-mode records
  if (s.startsWith("tarim")) return "tarim";
  if (s.startsWith("gubis")) return "gubis";
  if (s.startsWith("titck")) return "titck";
  if (s.startsWith("eu") || s.includes("safety_gate")) return "eu";
  return "other";
}
