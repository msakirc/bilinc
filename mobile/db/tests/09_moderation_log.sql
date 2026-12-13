-- ================================================================
-- 09_moderation_log.sql — admin moderation audit trail
-- ================================================================
-- Covers db/moderation_log.sql:
--   - AFTER UPDATE trigger logs a direct admin status change (actor + values).
--   - A change to a NON-tracked column is not logged.
--   - moderation_log RLS: only admins can read it.
--
-- All work wrapped in BEGIN/ROLLBACK.
-- NOTE: run deferred (no local DB). pg_prove when $LOCAL_TEST_DB + pg_prove available.
-- ================================================================
BEGIN;

SELECT * FROM no_plan();

-- ----------------------------------------------------------------
-- Seed: admin + consumer + listing + a review authored by the consumer
-- ----------------------------------------------------------------
INSERT INTO auth.users (id, email, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, is_super_admin, encrypted_password, aud, role)
VALUES
  ('00000000-0009-0000-0000-000000000001',
   'mod_admin@test.internal', NOW(), NOW(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
   false, crypt('pw', gen_salt('bf')), 'authenticated', 'authenticated'),
  ('00000000-0009-0000-0000-000000000002',
   'mod_consumer@test.internal', NOW(), NOW(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
   false, crypt('pw', gen_salt('bf')), 'authenticated', 'authenticated');

INSERT INTO public.users (id, username, user_type, reputation_score, credibility_level, is_active)
VALUES
  ('00000000-0009-0000-0000-000000000001', 'mod_admin',    'admin',    0, 'expert', true),
  ('00000000-0009-0000-0000-000000000002', 'mod_consumer', 'consumer', 0, 'novice', true);

INSERT INTO public.listings (id, slug, name, entity_type, city_code, status)
VALUES ('00000000-0009-0000-0000-0000000000aa', 'mod-biz', 'Mod Test Biz', 'business', '34', 'active');

INSERT INTO public.reviews (id, listing_id, user_id, rating, content, status)
VALUES ('00000000-0009-0000-0000-0000000000c1',
        '00000000-0009-0000-0000-0000000000aa',
        '00000000-0009-0000-0000-000000000002',
        2, 'a review to be moderated', 'active');

-- ----------------------------------------------------------------
-- TEST 1: an admin status change is logged
-- ----------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0009-0000-0000-000000000001', true);

UPDATE public.reviews SET status = 'hidden'
WHERE id = '00000000-0009-0000-0000-0000000000c1';

RESET ROLE;  -- read the log as superuser (bypasses RLS) to assert contents

SELECT is(
  (SELECT COUNT(*)::INTEGER FROM public.moderation_log
   WHERE entity_id = '00000000-0009-0000-0000-0000000000c1'),
  1,
  'log_moderation: one row recorded for the admin status change'
);

SELECT is(
  (SELECT entity_type FROM public.moderation_log WHERE entity_id = '00000000-0009-0000-0000-0000000000c1'),
  'review',
  'log_moderation: entity_type = review'
);

SELECT row_eq(
  $$SELECT field, old_value, new_value, actor_id
    FROM public.moderation_log WHERE entity_id = '00000000-0009-0000-0000-0000000000c1'$$,
  ROW('status', 'active', 'hidden', '00000000-0009-0000-0000-000000000001'::UUID),
  'log_moderation: field/old/new/actor captured correctly'
);

-- ----------------------------------------------------------------
-- TEST 2: a change to a NON-tracked column is NOT logged
-- (the trigger is scoped to OF status; editing content must not add a row)
-- ----------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0009-0000-0000-000000000001', true);

UPDATE public.reviews SET content = 'edited content'
WHERE id = '00000000-0009-0000-0000-0000000000c1';

RESET ROLE;

SELECT is(
  (SELECT COUNT(*)::INTEGER FROM public.moderation_log
   WHERE entity_id = '00000000-0009-0000-0000-0000000000c1'),
  1,
  'log_moderation: non-tracked column change adds no new log row'
);

-- ----------------------------------------------------------------
-- TEST 3: RLS — a non-admin cannot read the moderation log
-- ----------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0009-0000-0000-000000000002', true);

SELECT is(
  (SELECT COUNT(*)::INTEGER FROM public.moderation_log),
  0,
  'moderation_log_select_admin: consumer sees zero rows (RLS)'
);

-- ----------------------------------------------------------------
-- TEST 4: RLS — an admin CAN read the moderation log
-- ----------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0009-0000-0000-000000000001', true);

SELECT ok(
  (SELECT COUNT(*) FROM public.moderation_log) >= 1,
  'moderation_log_select_admin: admin can read the log'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
