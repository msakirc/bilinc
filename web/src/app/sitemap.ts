import type { MetadataRoute } from "next";
import { createAnonClient } from "@/lib/supabase/anon";
import { siteUrl } from "@/lib/seo/site";

// Regenerate at most once a day. The category set + UGC change slowly, and we
// don't want a Supabase fan-out on every crawler hit.
export const revalidate = 86400;

// Per-source cap. The indexable listing set (those with a fact/review) is small
// today and grows with content; the cap guards against an unbounded sitemap.
// Google caps a single sitemap at 50k URLs — shard via generateSitemaps past that.
const UGC_CAP = 5000;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const supabase = createAnonClient();

  const entries: MetadataRoute.Sitemap = [
    { url: siteUrl("/"), lastModified: now, changeFrequency: "daily", priority: 1 },
  ];

  // Categories (all) — high-value, slow-changing index targets. Google honors
  // <lastmod>; changefreq/priority are kept only as weak hints for other engines.
  try {
    const { data } = await supabase
      .from("categories")
      .select("slug, created_at")
      .order("sort_order");
    for (const c of data ?? []) {
      if (!c?.slug) continue;
      entries.push({
        url: siteUrl(`/kategori/${c.slug}`),
        ...(c.created_at ? { lastModified: c.created_at as string } : {}),
        changeFrequency: "weekly",
        priority: 0.6,
      });
    }
  } catch (err) {
    console.warn("[sitemap] categories unavailable — omitted from sitemap:", err);
  }

  // City hubs (/sehir/<slug>) — local landing pages, one row per city (81).
  // Only the hubs are listed; the city×category pages are discovered via the
  // hub's internal category links, which keeps the sitemap from fanning out to
  // 81×N DynamoDB probes on every regen.
  try {
    const { data } = await supabase.from("cities").select("slug").order("name");
    for (const c of data ?? []) {
      if (!c?.slug) continue;
      entries.push({
        url: siteUrl(`/sehir/${c.slug}`),
        lastModified: now,
        changeFrequency: "weekly",
        priority: 0.7,
      });
    }
  } catch (err) {
    console.warn("[sitemap] cities unavailable — omitted from sitemap:", err);
  }

  // Listings: ONLY those that carry a fact or review — i.e. the indexable set.
  // This deliberately matches the /isletme/[id] noindex gate: the ~1.7M
  // recent-but-empty catalog rows are noindex, so listing them here would
  // advertise noindex URLs. lastmod = latest UGC timestamp, the recrawl signal
  // Google actually honors (catalog updatedAt is static OSM-import time, not
  // when content changed).
  try {
    const lastmodById = new Map<string, string>();
    for (const table of ["facts", "reviews"] as const) {
      const { data } = await supabase
        .from(table)
        .select("listing_id, created_at")
        .eq("is_flagged", false)
        .order("created_at", { ascending: false })
        .limit(UGC_CAP);
      for (const row of data ?? []) {
        const lid = row?.listing_id as string | undefined;
        const ts = row?.created_at as string | undefined;
        if (!lid || !ts) continue;
        // ISO timestamps compare lexicographically === chronologically.
        const prev = lastmodById.get(lid);
        if (!prev || ts > prev) lastmodById.set(lid, ts);
      }
    }
    for (const [id, lastmod] of lastmodById) {
      entries.push({
        url: siteUrl(`/isletme/${id}`),
        lastModified: lastmod,
        changeFrequency: "weekly",
        priority: 0.6,
      });
    }
    console.warn(
      `[sitemap] emitted ${lastmodById.size} indexable listing URLs (listings with ≥1 fact/review; per-source cap ${UGC_CAP})`,
    );
  } catch (err) {
    console.warn("[sitemap] listings unavailable — omitted from sitemap:", err);
  }

  return entries;
}
