# Bilinç

Bilinç ("awareness") is a Turkish review platform that keeps **subjective reviews**
apart from **verifiable facts**. Facts (safety, health, quality, legal,
environmental, abuse, labor…) sit above reviews, carry their provenance, and are
verified or disputed by the community. Facts about a company cascade down an
ownership graph (holding → company → brand → product / branch), while reviews
stay on the node they were written for.

> **Status: on hold.** Development is paused. This repository and the public
> website are published as a **demo**: every business, brand, product, person,
> review and record you see is **fictional**. No real company data is included.

## Demo mode

The web app has a demo mode (`NEXT_PUBLIC_DEMO_MODE=1`) that needs no backend:

- Supabase client → in-memory PostgREST-style emulator over a fictional Turkish
  dataset (`web/src/lib/demo/`). Writes, sign-in and uploads are refused.
- DynamoDB catalog + search proxy → in-memory serving table and local search.
- `/panel` (business owners) and `/yonetim` (admin) redirect home.

```bash
cd web
npm install
npm run build:demo   # blanks every real backend env var, then `next build`
npm run start:demo   # http://localhost:3000
```

## Repository layout

```
web/        Next.js 16 web app (consumer site, business panel, admin) — SST/OpenNext on AWS
mobile/     Expo 54 / React Native app
  app/        Expo Router screens
  src/        services, stores, theme, i18n
  db/         PostgreSQL schema, RLS policies, migrations, pgTAP tests (Supabase)
  py/         data pipeline: catalog identity/dedup/merge, search index, image + facts tooling
  lambda/     search proxy (Turso FTS behind a SigV4 Lambda URL)
i18n/       shared tr/en translations (single source, synced into both apps)
supabase/   edge functions
```

Architecture in one line: user content and auth in **Supabase** (Postgres + RLS),
the business/product catalog in **DynamoDB**, full-text search in **Turso**
(SQLite FTS5) behind a Lambda proxy — all serverless.

## Tests

```bash
cd web && npm run test:unit                       # vitest
cd mobile && npx jest                             # jest
cd mobile/py && python -m pytest                  # catalog + facts pipeline
```

All fixtures use fictional names, products and barcodes.

## Configuration

Real deployments read their configuration from environment variables
(`*.env.example` files show the names). No credentials are committed.
