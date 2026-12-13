-- ================================================================
-- 11_trending.sql — home trending ranking RPC
-- ================================================================
-- Covers db/trending.sql (public.get_trending_listings(p_limit, p_days)):
--   - score = (active non-flagged reviews)*3 + (verified non-flagged facts)*5
--             + SUM(GREATEST(helpful_count,0)) over those reviews.
--   - helpful_count floored at 0 (a downvoted review can't drag score down).
--   - excludes: hidden/removed reviews, flagged reviews, pending/flagged facts,
--     product/brand listings, non-active listings, and activity outside the
--     window; a listing with only excluded activity (score 0) is dropped.
--   - ORDER BY score DESC, then most-recent activity DESC (tie-break).
--   - p_days is clamped to <=365 (a huge window can't resurrect old activity).
--   - p_limit is honored (and clamped to <=50, not exercised here — see the
--     live rolled-back validation for the 50 cap).
--
-- Isolated-DB test (empty engagement table) so the exact ordered result set is
-- deterministic. All work wrapped in BEGIN/ROLLBACK.
-- NOTE: run deferred (no local DB / pgtap ext). pg_prove when available. The
-- ranking logic was additionally proven on a live DB via a rolled-back plain-SQL
-- harness (id-scoped, tolerant of existing rows).
-- ================================================================
BEGIN;

SELECT * FROM no_plan();

-- ---------------------------------------------------------------- seed
-- 8 authors (reviews are UNIQUE(user_id, listing_id), so multiple reviews on
-- one listing need distinct users).
INSERT INTO auth.users (id, email, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, is_super_admin, encrypted_password, aud, role)
SELECT ('00000000-0011-0000-0000-00000000000' || g)::uuid,
       'tr_u' || g || '@test.internal', NOW(), NOW(),
       '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, false,
       crypt('pw', gen_salt('bf')), 'authenticated', 'authenticated'
FROM generate_series(1, 8) g;

INSERT INTO public.users (id, username, user_type, reputation_score, credibility_level, is_active)
SELECT ('00000000-0011-0000-0000-00000000000' || g)::uuid,
       'tr_u' || g, 'consumer', 0, 'novice', true
FROM generate_series(1, 8) g;

-- Listings: B1/B2 qualify; T1/T2 tie on score (differ on recency); B3 (score 0),
-- P1 (product), BR (removed), BO (400d-old) must all be excluded. C0 is an inert
-- company (business, no location, no engagement) that exists only to be P1's
-- parent — the validate_listing_hierarchy trigger requires products to have a
-- brand/company parent.
INSERT INTO public.listings (id, slug, name, entity_type, city_code, parent_id, status) VALUES
  ('00000000-0011-0000-0000-0000000000a0', 'tr-c0', 'Trend C0', 'business', NULL, NULL,                                   'active'),
  ('00000000-0011-0000-0000-0000000000b1', 'tr-b1', 'Trend B1', 'business', '34', NULL,                                   'active'),
  ('00000000-0011-0000-0000-0000000000b2', 'tr-b2', 'Trend B2', 'business', '34', NULL,                                   'active'),
  ('00000000-0011-0000-0000-0000000000b3', 'tr-b3', 'Trend B3', 'business', '34', NULL,                                   'active'),
  ('00000000-0011-0000-0000-0000000000c1', 'tr-t1', 'Trend T1', 'business', '34', NULL,                                   'active'),
  ('00000000-0011-0000-0000-0000000000c2', 'tr-t2', 'Trend T2', 'business', '34', NULL,                                   'active'),
  ('00000000-0011-0000-0000-0000000000d1', 'tr-p1', 'Trend P1', 'product',  NULL, '00000000-0011-0000-0000-0000000000a0', 'active'),
  ('00000000-0011-0000-0000-0000000000e1', 'tr-br', 'Trend BR', 'business', '34', NULL,                                   'removed'),
  ('00000000-0011-0000-0000-0000000000f1', 'tr-bo', 'Trend BO', 'business', '34', NULL,                                   'active');

-- B1: 2 active reviews (helpful 3,2 -> Σ5) + 1 verified fact = 2*3 + 1*5 + 5 = 16.
-- Noise that must NOT count: a hidden review, a flagged review, a pending fact,
-- a flagged verified fact.
INSERT INTO public.reviews (listing_id, user_id, rating, content, status, is_flagged, helpful_count, created_at) VALUES
  ('00000000-0011-0000-0000-0000000000b1','00000000-0011-0000-0000-000000000001',5,'r','active',false, 3, NOW()-INTERVAL '1 hour'),
  ('00000000-0011-0000-0000-0000000000b1','00000000-0011-0000-0000-000000000002',4,'r','active',false, 2, NOW()-INTERVAL '2 hour'),
  ('00000000-0011-0000-0000-0000000000b1','00000000-0011-0000-0000-000000000003',4,'r','hidden',false, 9, NOW()-INTERVAL '1 hour'),
  ('00000000-0011-0000-0000-0000000000b1','00000000-0011-0000-0000-000000000004',4,'r','active',true,  9, NOW()-INTERVAL '1 hour');
INSERT INTO public.facts (listing_id, user_id, statement, category, verification_status, is_flagged, created_at) VALUES
  ('00000000-0011-0000-0000-0000000000b1','00000000-0011-0000-0000-000000000005','s','safety','verified',false, NOW()-INTERVAL '1 hour'),
  ('00000000-0011-0000-0000-0000000000b1','00000000-0011-0000-0000-000000000006','s','safety','pending', false, NOW()-INTERVAL '1 hour'),
  ('00000000-0011-0000-0000-0000000000b1','00000000-0011-0000-0000-000000000007','s','safety','verified',true,  NOW()-INTERVAL '1 hour');

-- B2: 1 active review, helpful_count -5 (must floor to 0) -> score = 1*3 = 3.
INSERT INTO public.reviews (listing_id, user_id, rating, content, status, is_flagged, helpful_count, created_at) VALUES
  ('00000000-0011-0000-0000-0000000000b2','00000000-0011-0000-0000-000000000001',3,'r','active',false, -5, NOW()-INTERVAL '5 day');

-- B3: only a flagged review + a pending fact -> score 0 -> excluded.
INSERT INTO public.reviews (listing_id, user_id, rating, content, status, is_flagged, helpful_count, created_at) VALUES
  ('00000000-0011-0000-0000-0000000000b3','00000000-0011-0000-0000-000000000002',2,'r','active',true, 0, NOW()-INTERVAL '1 day');
INSERT INTO public.facts (listing_id, user_id, statement, category, verification_status, is_flagged, created_at) VALUES
  ('00000000-0011-0000-0000-0000000000b3','00000000-0011-0000-0000-000000000005','s','safety','pending',false, NOW()-INTERVAL '1 day');

-- T1 / T2: one verified fact each -> score 5 each; T2's fact is newer, so T2
-- must sort before T1 on the recency tie-break.
INSERT INTO public.facts (listing_id, user_id, statement, category, verification_status, is_flagged, created_at) VALUES
  ('00000000-0011-0000-0000-0000000000c1','00000000-0011-0000-0000-000000000005','s','safety','verified',false, NOW()-INTERVAL '3 day'),
  ('00000000-0011-0000-0000-0000000000c2','00000000-0011-0000-0000-000000000006','s','safety','verified',false, NOW()-INTERVAL '1 day');

-- P1 (product) + BR (removed): real qualifying activity, excluded by entity/status.
INSERT INTO public.reviews (listing_id, user_id, rating, content, status, is_flagged, helpful_count, created_at) VALUES
  ('00000000-0011-0000-0000-0000000000d1','00000000-0011-0000-0000-000000000001',5,'r','active',false, 0, NOW()-INTERVAL '1 day'),
  ('00000000-0011-0000-0000-0000000000e1','00000000-0011-0000-0000-000000000001',5,'r','active',false, 0, NOW()-INTERVAL '1 day');
INSERT INTO public.facts (listing_id, user_id, statement, category, verification_status, is_flagged, created_at) VALUES
  ('00000000-0011-0000-0000-0000000000d1','00000000-0011-0000-0000-000000000005','s','safety','verified',false, NOW()-INTERVAL '1 day');

-- BO: real qualifying activity but 400 days old -> outside the clamped 365 window.
INSERT INTO public.reviews (listing_id, user_id, rating, content, status, is_flagged, helpful_count, created_at) VALUES
  ('00000000-0011-0000-0000-0000000000f1','00000000-0011-0000-0000-000000000001',5,'r','active',false, 4, NOW()-INTERVAL '400 day');
INSERT INTO public.facts (listing_id, user_id, statement, category, verification_status, is_flagged, created_at) VALUES
  ('00000000-0011-0000-0000-0000000000f1','00000000-0011-0000-0000-000000000005','s','safety','verified',false, NOW()-INTERVAL '400 day');

-- ---------------------------------------------------------------- TEST 1: score formula
SELECT is(
  (SELECT score::int FROM public.get_trending_listings(50, 30) WHERE listing_id = '00000000-0011-0000-0000-0000000000b1'),
  16,
  'trending: B1 score = reviews*3 + facts*5 + Σhelpful (noise/hidden/flagged/pending excluded)'
);

-- ---------------------------------------------------------------- TEST 2: helpful floor
SELECT is(
  (SELECT score::int FROM public.get_trending_listings(50, 30) WHERE listing_id = '00000000-0011-0000-0000-0000000000b2'),
  3,
  'trending: B2 score = 3 — negative helpful_count floored to 0, not subtracted'
);

-- ---------------------------------------------------------------- TEST 3: order + tie-break
SELECT results_eq(
  $$ SELECT listing_id FROM public.get_trending_listings(50, 30) $$,
  $$ VALUES ('00000000-0011-0000-0000-0000000000b1'::uuid),
            ('00000000-0011-0000-0000-0000000000c2'::uuid),
            ('00000000-0011-0000-0000-0000000000c1'::uuid),
            ('00000000-0011-0000-0000-0000000000b2'::uuid) $$,
  'trending: ordered by score DESC then recency DESC — [B1(16), T2(5,newer), T1(5,older), B2(3)]'
);

-- ---------------------------------------------------------------- TEST 4: exclusions
SELECT is(
  (SELECT COUNT(*)::int FROM public.get_trending_listings(50, 30)
   WHERE listing_id IN ('00000000-0011-0000-0000-0000000000b3',    -- score 0
                        '00000000-0011-0000-0000-0000000000d1',    -- product
                        '00000000-0011-0000-0000-0000000000e1',    -- removed
                        '00000000-0011-0000-0000-0000000000f1')),  -- outside window
  0,
  'trending: score-0 / product / removed / stale listings are all excluded'
);

-- ---------------------------------------------------------------- TEST 5: p_days ceiling
SELECT is(
  (SELECT COUNT(*)::int FROM public.get_trending_listings(50, 100000)
   WHERE listing_id = '00000000-0011-0000-0000-0000000000f1'),
  0,
  'trending: a huge p_days is clamped to 365 — 400-day-old activity stays excluded'
);

-- ---------------------------------------------------------------- TEST 6: p_limit honored
SELECT is(
  (SELECT COUNT(*)::int FROM public.get_trending_listings(1, 30)),
  1,
  'trending: p_limit is honored (1 row)'
);
SELECT is(
  (SELECT listing_id FROM public.get_trending_listings(1, 30)),
  '00000000-0011-0000-0000-0000000000b1'::uuid,
  'trending: p_limit=1 returns the top-ranked listing (B1)'
);

SELECT * FROM finish();
ROLLBACK;
