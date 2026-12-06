-- ================================================================
-- 10_decide_report.sql — atomic content-report decision RPC
-- ================================================================
-- Covers db/decide_report.sql (public.decide_report(p_report, p_action)):
--   - non-admin caller is rejected (42501) — the in-body is_admin guard.
--   - 'hide' on a review: status -> 'removed', is_flagged -> false, AND every
--     pending report against that SAME content is resolved to 'actioned'
--     (not just the one passed in).
--   - 'dismiss': resolves only the one report; the content is left untouched.
--   - 'hide' on a fact: verification_status -> 'retracted', is_flagged -> false.
--
-- All work wrapped in BEGIN/ROLLBACK.
-- NOTE: run deferred (no local DB). pg_prove when $LOCAL_TEST_DB + pg_prove available.
-- ================================================================
BEGIN;

SELECT * FROM no_plan();

-- ----------------------------------------------------------------
-- Seed: admin + two reporters + an author, a listing, a review and a fact
-- authored by the author, and pending reports against each.
-- ----------------------------------------------------------------
INSERT INTO auth.users (id, email, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, is_super_admin, encrypted_password, aud, role)
VALUES
  ('00000000-0010-0000-0000-000000000001', 'dr_admin@test.internal',    NOW(), NOW(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, false, crypt('pw', gen_salt('bf')), 'authenticated', 'authenticated'),
  ('00000000-0010-0000-0000-000000000002', 'dr_reporterA@test.internal',NOW(), NOW(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, false, crypt('pw', gen_salt('bf')), 'authenticated', 'authenticated'),
  ('00000000-0010-0000-0000-000000000003', 'dr_reporterB@test.internal',NOW(), NOW(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, false, crypt('pw', gen_salt('bf')), 'authenticated', 'authenticated'),
  ('00000000-0010-0000-0000-000000000004', 'dr_author@test.internal',   NOW(), NOW(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, false, crypt('pw', gen_salt('bf')), 'authenticated', 'authenticated');

INSERT INTO public.users (id, username, user_type, reputation_score, credibility_level, is_active)
VALUES
  ('00000000-0010-0000-0000-000000000001', 'dr_admin',     'admin',    0, 'expert', true),
  ('00000000-0010-0000-0000-000000000002', 'dr_reporterA', 'consumer', 0, 'novice', true),
  ('00000000-0010-0000-0000-000000000003', 'dr_reporterB', 'consumer', 0, 'novice', true),
  ('00000000-0010-0000-0000-000000000004', 'dr_author',    'consumer', 0, 'novice', true);

INSERT INTO public.listings (id, slug, name, entity_type, city_code, status)
VALUES ('00000000-0010-0000-0000-0000000000aa', 'dr-biz', 'Decide Report Biz', 'business', '34', 'active');

INSERT INTO public.reviews (id, listing_id, user_id, rating, content, status, is_flagged)
VALUES ('00000000-0010-0000-0000-0000000000c1',
        '00000000-0010-0000-0000-0000000000aa',
        '00000000-0010-0000-0000-000000000004',
        2, 'a review to be hidden', 'active', true);

INSERT INTO public.facts (id, listing_id, user_id, statement, category, verification_status, is_flagged)
VALUES ('00000000-0010-0000-0000-0000000000f1',
        '00000000-0010-0000-0000-0000000000aa',
        '00000000-0010-0000-0000-000000000004',
        'a community fact to be retracted', 'safety', 'pending', true);

-- Two reporters flag the SAME review; one flags the fact (later, a second).
INSERT INTO public.content_reports (id, reporter_id, content_type, content_id, reason, status)
VALUES
  ('00000000-0010-0000-0000-0000000000d1', '00000000-0010-0000-0000-000000000002', 'review', '00000000-0010-0000-0000-0000000000c1', 'offensive',  'pending'),
  ('00000000-0010-0000-0000-0000000000d2', '00000000-0010-0000-0000-000000000003', 'review', '00000000-0010-0000-0000-0000000000c1', 'harassment', 'pending'),
  ('00000000-0010-0000-0000-0000000000d3', '00000000-0010-0000-0000-000000000002', 'fact',   '00000000-0010-0000-0000-0000000000f1', 'false_info', 'pending'),
  ('00000000-0010-0000-0000-0000000000d4', '00000000-0010-0000-0000-000000000003', 'fact',   '00000000-0010-0000-0000-0000000000f1', 'false_info', 'pending');

-- ----------------------------------------------------------------
-- TEST 1: a non-admin caller is rejected (42501)
-- ----------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0010-0000-0000-000000000002', true);

SELECT throws_ok(
  $$ SELECT public.decide_report('00000000-0010-0000-0000-0000000000d1', 'hide') $$,
  '42501',
  NULL,
  'decide_report: non-admin caller is rejected (42501)'
);

RESET ROLE;

-- The rejected call must not have changed anything.
SELECT is(
  (SELECT status FROM public.reviews WHERE id = '00000000-0010-0000-0000-0000000000c1'),
  'active',
  'decide_report: rejected call left the review untouched'
);

-- ----------------------------------------------------------------
-- TEST 2: admin 'hide' on a review removes it AND resolves every pending
-- report against that content (d1 AND d2), not just the one passed in.
-- ----------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0010-0000-0000-000000000001', true);

SELECT lives_ok(
  $$ SELECT public.decide_report('00000000-0010-0000-0000-0000000000d1', 'hide') $$,
  'decide_report: admin hide on a review succeeds'
);

RESET ROLE;

SELECT row_eq(
  $$ SELECT status, is_flagged FROM public.reviews WHERE id = '00000000-0010-0000-0000-0000000000c1' $$,
  ROW('removed', false),
  'decide_report: hide set review status=removed and is_flagged=false'
);

SELECT is(
  (SELECT COUNT(*)::INTEGER FROM public.content_reports
   WHERE content_type = 'review' AND content_id = '00000000-0010-0000-0000-0000000000c1'
     AND status = 'actioned'),
  2,
  'decide_report: hide resolved ALL pending reports for the content (both d1 and d2)'
);

-- ----------------------------------------------------------------
-- TEST 3: admin 'dismiss' resolves only the one report; content untouched.
-- ----------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0010-0000-0000-000000000001', true);

SELECT lives_ok(
  $$ SELECT public.decide_report('00000000-0010-0000-0000-0000000000d3', 'dismiss') $$,
  'decide_report: admin dismiss on a fact report succeeds'
);

RESET ROLE;

SELECT is(
  (SELECT status FROM public.content_reports WHERE id = '00000000-0010-0000-0000-0000000000d3'),
  'dismissed',
  'decide_report: dismiss marked the one report dismissed'
);

SELECT is(
  (SELECT verification_status FROM public.facts WHERE id = '00000000-0010-0000-0000-0000000000f1'),
  'pending',
  'decide_report: dismiss left the fact untouched (still pending, not retracted)'
);

SELECT is(
  (SELECT status FROM public.content_reports WHERE id = '00000000-0010-0000-0000-0000000000d4'),
  'pending',
  'decide_report: dismiss did not touch the sibling pending report (d4)'
);

-- ----------------------------------------------------------------
-- TEST 4: admin 'hide' on a fact retracts it and clears is_flagged.
-- ----------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0010-0000-0000-000000000001', true);

SELECT lives_ok(
  $$ SELECT public.decide_report('00000000-0010-0000-0000-0000000000d4', 'hide') $$,
  'decide_report: admin hide on a fact succeeds'
);

RESET ROLE;

SELECT row_eq(
  $$ SELECT verification_status, is_flagged FROM public.facts WHERE id = '00000000-0010-0000-0000-0000000000f1' $$,
  ROW('retracted', false),
  'decide_report: hide set fact verification_status=retracted and is_flagged=false'
);

SELECT * FROM finish();
ROLLBACK;
