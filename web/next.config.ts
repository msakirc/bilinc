import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

const nextConfig: NextConfig = {
  // App uses no next/image component (only raw <img> + remote URLs), so image
  // optimization is dead weight. `unoptimized: true` does NOT skip OpenNext's
  // image-optimization Lambda — it's still deployed on every `sst deploy`. What it
  // does: the optimizer returns original bytes without ever calling `sharp`, so the
  // Windows `sharp` install failure (mkdtemp ENOENT on the colon in the abs temp
  // path → "Could not install dependencies") is inconsequential — the Lambda runs
  // fine without it and /_next/image returns 200. Net: `sst deploy` runs native on
  // Windows (no WSL), the build error is cosmetic, the image Lambda is harmless
  // dead weight ($0, app never emits /_next/image URLs).
  //
  // CWV / image perf is handled WITHOUT next/image ON PURPOSE — do not "optimize"
  // by switching to next/image: (1) catalog photo hosts are unknowable (OSM /
  // Overture / OpenFoodFacts / …), so `remotePatterns` would need a wildcard
  // (an SSRF-shaped footgun via the optimizer); (2) many catalog URLs are
  // dead/hotlink-blocked, and next/image's optimizer 500s on them — we rely on
  // raw <img> `onError` → placeholder (Thumbnail + the listing hero) instead.
  // So CWV is tuned via attributes: lazy/eager + fetchPriority on the LCP hero,
  // fixed-aspect containers for zero CLS. Real BYTE reduction needs a transform
  // CDN (Cloudflare Images / a resize proxy) — a deliberate, cost-gated decision,
  // not a config flip.
  images: { unoptimized: true },

  // Baseline security headers for every response (emitted as CloudFront/Lambda
  // response headers by OpenNext). Deliberately conservative — no full
  // Content-Security-Policy script/style allowlist (that needs per-request
  // nonces and would break Next's inline bootstrap), but `frame-ancestors`
  // still gives clickjacking protection. HSTS omits `includeSubDomains` so it
  // can't force HTTPS onto unrelated subdomains.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-DNS-Prefetch-Control", value: "on" },
          { key: "Strict-Transport-Security", value: "max-age=63072000" },
          {
            key: "Permissions-Policy",
            // geolocation=(self): the home "near you" rail uses it. Everything
            // else the app never calls is denied.
            value: "geolocation=(self), camera=(), microphone=(), browsing-topics=()",
          },
          {
            key: "Content-Security-Policy",
            value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
          },
        ],
      },
    ];
  },
};

// Wrap with Sentry. Preserves the headers() + images config above. Sourcemaps
// upload only when SENTRY_AUTH_TOKEN (+ org/project) are present; otherwise the
// build proceeds without upload. `silent` keeps deploy logs clean.
export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  silent: !process.env.CI,
  widenClientFileUpload: true,
  disableLogger: true,
});
