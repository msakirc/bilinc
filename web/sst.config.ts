/// <reference path="./.sst/platform/config.d.ts" />

// SST v4 deploy for the Bilinç Next.js web app.
//
// Targets AWS via OpenNext under the hood: Lambda (server) + CloudFront + S3.
// Region is pinned to eu-central-1 to sit next to the catalog DynamoDB table and
// the search Lambda (same account/region as mobile's data layer) — minimal
// cross-region latency and $0/mo at launch traffic (Lambda + CloudFront always-free).
//
// Deploy (pick the AWS profile that owns the catalog Lambda):
//   AWS_PROFILE=bilinc-serverless npx sst deploy --stage prod
//
// Public DEMO deploy (fictional dataset, no backend values shipped anywhere):
//   CLOUDFLARE_ZONE_ID=<zone> node scripts/with-demo-env.mjs npx sst deploy --stage prod
//
// All NEXT_PUBLIC_* values below are non-secret unauthenticated client config
// (mirrors web/src/lib/aws/config.ts). They are read from the deployer's env
// (.env.local locally / CI secrets in pipeline), with the same public defaults
// as mobile as a fallback so a missing var fails loud only for the truly required ones.
export default $config({
  app(input) {
    return {
      name: "bilinc-web",
      // prod resources survive `sst remove`; non-prod stages are disposable.
      removal: input?.stage === "prod" ? "retain" : "remove",
      protect: ["prod"].includes(input?.stage ?? ""),
      home: "aws",
      providers: {
        aws: {
          region: "eu-central-1",
        },
        // DNS for the custom domain lives at Cloudflare (GoDaddy delegates NS to
        // CF). Auth via CLOUDFLARE_API_TOKEN env (Zone:DNS:Edit + Zone:Read on the
        // bilinç.net zone). Token is a secret — keep it in .env.local (gitignored),
        // never commit.
        // Pin 6.15.0 exactly: it's the ONLY compatible version. SST 4.15.2
        // requires cloudflare >= 6.15.0, but 6.16+ changed WorkersScriptArgs
        // compatibilityDate to Input<string | undefined>, which SST's platform
        // code (cloudflare/ssr-site.ts → normalizeCompatibility) rejects. Next's
        // build typecheck scans .sst/, so that mismatch fails `next build`.
        cloudflare: "6.15.0",
      },
    };
  },
  async run() {
    // Demo build (NEXT_PUBLIC_DEMO_MODE=1): every read is served from the in-repo
    // fictional dataset, so the Lambda gets NO backend config or R2 secrets.
    const demo = process.env.NEXT_PUBLIC_DEMO_MODE === "1";
    new sst.aws.Nextjs("Web", {
      path: ".",
      // DURABLE Windows-deploy fix. Default is `npx --yes @opennextjs/aws@<v> build`.
      // We append a dereference pass: OpenNext preserves traced-module symlinks
      // (Sentry's require/import-in-the-middle), which on Windows are absolute
      // C:\ paths → dead in the Linux Lambda → server 500s at init. The extra step
      // materializes every symlink in .open-next into real files BEFORE SST zips.
      // Pin the OpenNext version so the build is reproducible. See
      // scripts/deref-open-next.mjs + memory: opennext-windows-image-bug.
      buildCommand: "npx --yes @opennextjs/aws@3.9.14 build && node scripts/deref-open-next.mjs",
      // Custom domain. IDN bilinç.net MUST be the punycode form here — ACM and
      // CloudFront reject unicode. ACM cert is auto-created in us-east-1 (required
      // for CloudFront) and DNS-validated via Cloudflare. apex is primary; www
      // redirects to it. Records are created DNS-only (no CF proxy in front of
      // CloudFront).
      domain: {
        name: "xn--bilin-2ra.net",
        // Pass the zone ID explicitly. SST's name-based ZoneLookup fails for this
        // IDN: it searches Cloudflare by punycode "xn--bilin-2ra.net" but the zone
        // is stored under its unicode name "bilinç.net", so the match misses.
        // Giving the zone ID skips the lookup entirely.
        dns: sst.cloudflare.dns({ zone: process.env.CLOUDFLARE_ZONE_ID! }),
        redirects: ["www.xn--bilin-2ra.net"],
      },
      // NEXT_PUBLIC_* are build-time inlined into the client bundle + available to
      // the server Lambda. The R2_* keys below are SERVER-ONLY SECRETS (no
      // NEXT_PUBLIC_ prefix → Next never inlines them into the client bundle); they
      // reach only the server Lambda, where the /api/admin/listing-photos/approve
      // route uses them to copy approved storefront photos to R2. Sourced from the
      // deployer env (.env.local locally / CI secret in pipeline).
      environment: demo
        ? { NEXT_PUBLIC_DEMO_MODE: "1" }
        : {
        NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL!,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        NEXT_PUBLIC_AWS_REGION:
          process.env.NEXT_PUBLIC_AWS_REGION ?? "eu-central-1",
        NEXT_PUBLIC_COGNITO_IDENTITY_POOL_ID:
          process.env.NEXT_PUBLIC_COGNITO_IDENTITY_POOL_ID!,
        NEXT_PUBLIC_DYNAMODB_TABLE:
          process.env.NEXT_PUBLIC_DYNAMODB_TABLE ?? "bilinc-catalog-v2",
        NEXT_PUBLIC_SEARCH_URL: process.env.NEXT_PUBLIC_SEARCH_URL!,
        R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID ?? "",
        R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID ?? "",
        R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY ?? "",
        R2_BUCKET: process.env.R2_BUCKET ?? "",
        R2_PUBLIC_BASE: process.env.R2_PUBLIC_BASE ?? "",
        },
    });
  },
});
