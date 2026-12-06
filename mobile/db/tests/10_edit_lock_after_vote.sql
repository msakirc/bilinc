-- ================================================================
-- 10_edit_lock_after_vote.sql — "edit until first vote" lock (policy B)
-- ================================================================
-- Covers db/edit_lock_after_vote.sql — BEFORE UPDATE SECURITY INVOKER triggers:
--   reviews: block edits to rating / content / title once ANY review_votes row
--            exists for the review.
--   facts:   block edits to statement / category once the fact is non-pending
--            OR any fact_checks / fact_votes row exists for it.
-- A contribution is editable by its author up to the moment it receives its
-- first community signal; after that the recorded text is frozen so votes can't
-- be retroactively attached to different content.
--
-- Pattern: author edits their OWN row (reviews_update_own / facts_update_own
-- authorise it); votes are seeded as postgres (bypassing RLS). content/rating/
-- statement/category are NOT in the self-write guard set (09), so only the
-- edit-lock can fire here — clean isolation.
--
-- All work wrapped in BEGIN/ROLLBACK.
-- NOTE: run deferred (no local DB / pg_prove here). Execute via db/tests/run.sh
-- against a THROWAWAY Supabase project (never prod). The trigger was live-proven
-- on prod by ad-hoc rolled-back impersonation when it shipped.
-- ================================================================
BEGIN;

SELECT * FROM no_plan();

-- ----------------------------------------------------------------
-- Seed: author + a separate voter + a listing + author's review & two facts.
-- ----------------------------------------------------------------
INSERT INTO auth.users (id, email, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, is_super_admin, encrypted_password, aud, role)
VALUES
  ('00000000-0010-0000-0000-000000000001',
   'lock_author@test.internal', NOW(), NOW(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
   false, crypt('pw', gen_salt('bf')), 'authenticated', 'authenticated'),
  ('00000000-0010-0000-0000-000000000002',
   'lock_voter@test.internal', NOW(), NOW(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
   false, crypt('pw', gen_salt('bf')), 'authenticated', 'authenticated');

INSERT INTO public.users (id, username, user_type, reputation_score, credibility_level, is_active)
VALUES
  ('00000000-0010-0000-0000-000000000001', 'lock_author', 'consumer', 150, 'contributor', true),
  ('00000000-0010-0000-0000-000000000002', 'lock_voter',  'consumer', 150, 'contributor', true);

INSERT INTO public.listings (id, slug, name, entity_type, city_code, status)
VALUES ('00000000-0010-0000-0000-0000000000aa', 'lock-biz', 'Lock Test Biz', 'business', '34', 'active');

INSERT INTO public.reviews (id, listing_id, user_id, rating, content)
VALUES ('00000000-0010-0000-0000-0000000000d1',
        '00000000-0010-0000-0000-0000000000aa',
        '00000000-0010-0000-0000-000000000001', 4, 'Original review body.');

INSERT INTO public.facts (id, listing_id, user_id, category, statement)
VALUES
  ('00000000-0010-0000-0000-0000000000f1',
   '00000000-0010-0000-0000-0000000000aa',
   '00000000-0010-0000-0000-000000000001', 'safety', 'Original fact one (will get a vote).'),
  ('00000000-0010-0000-0000-0000000000f2',
   '00000000-0010-0000-0000-0000000000aa',
   '00000000-0010-0000-0000-000000000001', 'quality', 'Original fact two (will be verified).');

-- ----------------------------------------------------------------
-- TEST 1: BEFORE any vote, the author may edit their review and fact.
-- ----------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0010-0000-0000-000000000001', true);

SELECT lives_ok(
  $$UPDATE public.reviews SET content = 'Edited before any vote.'
    WHERE id = '00000000-0010-0000-0000-0000000000d1'$$,
  'edit-lock: review content is editable while it has no votes'
);
SELECT lives_ok(
  $$UPDATE public.facts SET statement = 'Edited before any signal.'
    WHERE id = '00000000-0010-0000-0000-0000000000f1'$$,
  'edit-lock: pending fact with no checks/votes is editable'
);

-- ----------------------------------------------------------------
-- TEST 2: a vote arrives on the review → content & rating freeze.
-- ----------------------------------------------------------------
RESET ROLE;
INSERT INTO public.review_votes (review_id, user_id, vote_type)
VALUES ('00000000-0010-0000-0000-0000000000d1',
        '00000000-0010-0000-0000-000000000002', 'helpful');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0010-0000-0000-000000000001', true);

SELECT throws_ok(
  $$UPDATE public.reviews SET content = 'Sneaky post-vote rewrite.'
    WHERE id = '00000000-0010-0000-0000-0000000000d1'$$,
  NULL,
  'edit-lock: review content edit is blocked once a vote exists'
);
SELECT throws_ok(
  $$UPDATE public.reviews SET rating = 1
    WHERE id = '00000000-0010-0000-0000-0000000000d1'$$,
  NULL,
  'edit-lock: review rating edit is blocked once a vote exists'
);

-- ----------------------------------------------------------------
-- TEST 3: a fact_vote arrives on fact one → statement freezes.
-- ----------------------------------------------------------------
RESET ROLE;
INSERT INTO public.fact_votes (fact_id, user_id, vote_type)
VALUES ('00000000-0010-0000-0000-0000000000f1',
        '00000000-0010-0000-0000-000000000002', 'helpful');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0010-0000-0000-000000000001', true);

SELECT throws_ok(
  $$UPDATE public.facts SET statement = 'Rewritten after a vote landed.'
    WHERE id = '00000000-0010-0000-0000-0000000000f1'$$,
  NULL,
  'edit-lock: fact statement edit is blocked once a fact_vote exists'
);

-- ----------------------------------------------------------------
-- TEST 4: fact two is moved off 'pending' (admin verifies) → category freezes,
-- even with zero votes (the non-pending condition alone locks it).
-- ----------------------------------------------------------------
RESET ROLE;
UPDATE public.facts SET verification_status = 'verified'
WHERE id = '00000000-0010-0000-0000-0000000000f2';

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0010-0000-0000-000000000001', true);

SELECT throws_ok(
  $$UPDATE public.facts SET category = 'legal'
    WHERE id = '00000000-0010-0000-0000-0000000000f2'$$,
  NULL,
  'edit-lock: category edit is blocked once a fact is non-pending'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
