-- =====================================================
-- TRENDING LISTINGS — Supabase-aggregated top-N
-- =====================================================
-- Replaces the old client-side "recently added, filter totalReviews>0" heuristic
-- in mobile getTrendingListings (DatabaseService). The serving catalog
-- (DynamoDB) carries rating=0 / totalReviews=0 on fresh loads because ALL user
-- engagement (reviews, facts, votes) lives in Supabase, not the catalog — so a
-- catalog-side "trending" signal is impossible. This RPC ranks listing ids by
-- RECENT engagement here in Supabase; the app hydrates the card data from the
-- DynamoDB serving projection (batchGetCards) using the returned ids.
--
-- Ranking (per active BUSINESS listing, over the last p_days window):
--     score = (recent active reviews)      * 3
--           + (recent verified facts)      * 5   -- facts are first-class
--           + SUM(recent reviews.helpful_count)  -- community-endorsed activity
--   Only score > 0 rows are returned; ties break on most-recent activity.
-- Facts weigh heavier than reviews because a verified fact is the platform's
-- core signal. Tune the 3/5 weights + window here without any app change.
--
-- Cold start: with no recent engagement the RPC returns 0 rows and the app
-- falls back to its recently-added-with-reviews heuristic. Home renders either
-- way; the ranking only sharpens as real data accrues.
--
-- SECURITY DEFINER so the ranking is identical for every caller (anon guest home
-- included) and independent of per-row RLS visibility. It only ever reads/returns
-- already-public data: active non-flagged reviews, verified non-flagged facts,
-- and the resulting listing_id + numeric score. No writes.
--
-- The function is the public (anon-callable) boundary, so it clamps its own
-- inputs server-side — p_limit to [0,50] and p_days to [1,365] — regardless of
-- what a caller sends. Without this, a hostile anon call (p_days=>100000,
-- p_limit=>1e6) would defeat the covering indexes (window predicate matches
-- everything) and force a full platform-wide aggregation + million-row sort =
-- Postgres + DynamoDB (billable) DoS amplifier. The app callers also clamp, but
-- the DB is authoritative.
--
-- Run order: after tables.sql + policies.sql (needs reviews/facts/listings).
-- This file also creates the covering partial indexes the aggregation actually
-- needs (idx_reviews_trending / idx_facts_trending) — the base-schema indexes
-- (idx_reviews_created, idx_reviews_status, idx_facts_status) don't serve the
-- "recent + active + not-flagged, grouped by listing" scan this RPC runs on
-- every (uncached, anon) home render.
-- Idempotent (CREATE OR REPLACE + IF NOT EXISTS). Safe to re-run.
-- =====================================================

-- Drop the dead Supabase-catalog-era overload get_trending_listings(text,char,int)
-- (base tables.sql:1851). It joined listings/categories for city_name/category_name,
-- but the catalog serving layer moved to DynamoDB, so it returns stale/empty rows
-- and nothing calls it (web trending → /api/catalog/recent; mobile → the int,int
-- RPC below). cleanup-migrated-tables.sql already lists it for removal; drop it here
-- so this new RPC isn't shadowed by a confusing duplicate. No CASCADE: if anything
-- unexpectedly depends on it, fail loud rather than silently drop dependents.
DROP FUNCTION IF EXISTS public.get_trending_listings(TEXT, CHAR, INTEGER);

-- Covering partial indexes for the recent-engagement scan. The window predicate
-- (created_at >= since) is the selective one; INCLUDE lets the group-by/sum stay
-- index-only. Predicate mirrors the RPC's WHERE exactly so the planner uses it.
CREATE INDEX IF NOT EXISTS idx_reviews_trending
  ON public.reviews (created_at) INCLUDE (listing_id, helpful_count)
  WHERE status = 'active' AND is_flagged = FALSE;

CREATE INDEX IF NOT EXISTS idx_facts_trending
  ON public.facts (created_at) INCLUDE (listing_id)
  WHERE verification_status = 'verified' AND is_flagged = FALSE;

CREATE OR REPLACE FUNCTION public.get_trending_listings(
  p_limit INT DEFAULT 5,
  p_days  INT DEFAULT 30
)
RETURNS TABLE (listing_id UUID, score NUMERIC)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
  WITH window_bounds AS (
    -- Clamp the window to [1,365] days — floor stops a zero/negative window,
    -- ceiling stops an anon caller from forcing a full-history scan.
    SELECT NOW() - (LEAST(GREATEST(p_days, 1), 365) || ' days')::interval AS since
  ),
  recent_reviews AS (
    SELECT r.listing_id,
           COUNT(*)::numeric                          AS rv,
           -- Floor helpful_count at 0 (it's a net vote count that can go
           -- negative) so a downvoted review can't drag score below its base —
           -- matches the GREATEST(helpful_count,0) convention used elsewhere.
           COALESCE(SUM(GREATEST(r.helpful_count, 0)), 0)::numeric AS hv,
           MAX(r.created_at)                          AS last_at
    FROM reviews r, window_bounds w
    WHERE r.status = 'active'
      AND r.is_flagged = FALSE
      AND r.created_at >= w.since
    GROUP BY r.listing_id
  ),
  recent_facts AS (
    SELECT f.listing_id,
           COUNT(*)::numeric AS fv,
           MAX(f.created_at) AS last_at
    FROM facts f, window_bounds w
    WHERE f.verification_status = 'verified'
      AND f.is_flagged = FALSE
      AND f.created_at >= w.since
    GROUP BY f.listing_id
  ),
  engagement AS (
    SELECT COALESCE(rr.listing_id, rf.listing_id) AS listing_id,
           COALESCE(rr.rv, 0) * 3
             + COALESCE(rf.fv, 0) * 5
             + COALESCE(rr.hv, 0)                 AS score,
           GREATEST(COALESCE(rr.last_at, '-infinity'::timestamptz),
                    COALESCE(rf.last_at, '-infinity'::timestamptz)) AS last_at
    FROM recent_reviews rr
    FULL OUTER JOIN recent_facts rf ON rf.listing_id = rr.listing_id
  )
  SELECT e.listing_id, e.score
  FROM engagement e
  JOIN listings l ON l.id = e.listing_id
  WHERE e.listing_id IS NOT NULL      -- insurance: FULL OUTER JOIN of two NULL keys
    AND l.status = 'active'
    AND l.entity_type = 'business'
    AND e.score > 0
  ORDER BY e.score DESC, e.last_at DESC
  LIMIT LEAST(GREATEST(p_limit, 0), 50);   -- cap the anon page size
$$;

-- Least-privilege: strip the implicit PUBLIC grant, then hand EXECUTE to the
-- roles that actually call it. anon is intentional — the home popular rail
-- renders for guests. Read-only over public data, so no escalation surface.
REVOKE ALL ON FUNCTION public.get_trending_listings(INT, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_trending_listings(INT, INT)
  TO anon, authenticated, service_role;
