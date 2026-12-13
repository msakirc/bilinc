import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/seo/site";

// Crawler policy. Indexable surface = home, business detail (/isletme), and
// category pages (/kategori). Everything else is either private (admin/biz
// panel/API) or an auth/transaction flow.
//
// Intentional split between Disallow and meta-noindex (they do NOT reinforce —
// a Disallowed page is never fetched, so its noindex is never read):
//  - /ara  is NOT disallowed: it's crawl-allowed + meta `noindex` (ara/layout)
//    so query pages are genuinely dropped from the index. Crawl cost is trivial
//    — the page runs no server-side search on load (search is client-side).
//  - /profil IS disallowed: for user profiles the goal is anti-crawl/anti-harvest
//    (privacy / KVKK), which Disallow delivers; the page's `noindex` is a
//    defense-in-depth fallback if the Disallow is ever lifted.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/yonetim",   // admin panel
        "/panel",     // business owner panel
        "/api",       // route handlers
        "/giris",     // login
        "/kayit",     // register
        "/sahiplen",  // ownership claim flow
        "/profil",    // user profiles — anti-harvest (privacy / KVKK)
        "/aktivite",  // authed activity feed
      ],
    },
    sitemap: siteUrl("/sitemap.xml"),
  };
}
