-- ================================================================
-- 08_listing_edit_field_whitelist.sql — listing_edits field allowlist
--   + users privilege self-escalation guard
-- ================================================================
-- Covers db/prelaunch_admin_hardening.sql:
--   (A) private.validate_listing_edit_field  — BEFORE INSERT/UPDATE trigger:
--       only allowlisted columns may be named in field_name.
--   (A) apply_approved_edit                   — defense-in-depth: never writes a
--       non-allowlisted column to listings, even for a pre-existing poison row.
--       Happy path: an approved edit to an allowlisted column IS applied.
--   (B) prevent_privilege_self_escalation     — a non-admin cannot raise their
--       own user_type / reputation_score / credibility_level.
--
-- All work wrapped in BEGIN/ROLLBACK.
-- NOTE: run deferred (no local DB). pg_prove when $LOCAL_TEST_DB + pg_prove available.
-- ================================================================
BEGIN;

SELECT * FROM no_plan();

-- ----------------------------------------------------------------
-- Seed: one consumer + one listing
-- ----------------------------------------------------------------
INSERT INTO auth.users (id, email, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, is_super_admin, encrypted_password, aud, role)
VALUES
  ('00000000-0008-0000-0000-000000000001',
   'edit_user@test.internal', NOW(), NOW(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
   false, crypt('pw', gen_salt('bf')), 'authenticated', 'authenticated');

INSERT INTO public.users (id, username, user_type, reputation_score, credibility_level, is_active)
VALUES ('00000000-0008-0000-0000-000000000001', 'edit_user', 'consumer', 0, 'novice', true);

INSERT INTO public.listings (id, slug, name, entity_type, city_code, status)
VALUES ('00000000-0008-0000-0000-0000000000aa', 'edit-biz', 'Edit Test Biz', 'business', '34', 'active');

-- ----------------------------------------------------------------
-- TEST 1: an allowlisted field_name ('name') can be submitted
-- ----------------------------------------------------------------
SELECT lives_ok(
  $$INSERT INTO public.listing_edits (id, listing_id, user_id, field_name, old_value, new_value, status)
    VALUES ('00000000-0008-0000-0000-0000000000e1',
            '00000000-0008-0000-0000-0000000000aa',
            '00000000-0008-0000-0000-000000000001',
            'name', 'Edit Test Biz', 'Renamed Biz', 'pending')$$,
  'validate_listing_edit_field: allowlisted field (name) is accepted'
);

-- ----------------------------------------------------------------
-- TEST 2: a NON-allowlisted field_name is rejected at insert
-- (average_rating is a sensitive computed column — must never be user-editable)
-- ----------------------------------------------------------------
SELECT throws_ok(
  $$INSERT INTO public.listing_edits (listing_id, user_id, field_name, new_value, status)
    VALUES ('00000000-0008-0000-0000-0000000000aa',
            '00000000-0008-0000-0000-000000000001',
            'average_rating', '5.0', 'pending')$$,
  '23514',
  'validate_listing_edit_field: non-allowlisted field (average_rating) is rejected with check_violation'
);

-- 'status' is equally off-limits (would let a user self-activate/remove listings)
SELECT throws_ok(
  $$INSERT INTO public.listing_edits (listing_id, user_id, field_name, new_value, status)
    VALUES ('00000000-0008-0000-0000-0000000000aa',
            '00000000-0008-0000-0000-000000000001',
            'status', 'active', 'pending')$$,
  '23514',
  'validate_listing_edit_field: non-allowlisted field (status) is rejected'
);

-- ----------------------------------------------------------------
-- TEST 3: approving an allowlisted pending edit APPLIES it to the listing
-- (apply_approved_edit happy path)
-- ----------------------------------------------------------------
UPDATE public.listing_edits
SET status = 'approved'
WHERE id = '00000000-0008-0000-0000-0000000000e1';

SELECT is(
  (SELECT name FROM public.listings WHERE id = '00000000-0008-0000-0000-0000000000aa'),
  'Renamed Biz',
  'apply_approved_edit: approving an allowlisted edit writes the new value to the listing'
);

-- ----------------------------------------------------------------
-- TEST 4: defense-in-depth — even a pre-existing poison row (field_name not
-- allowlisted) is refused at APPLY time. Bypass the insert validator to stage
-- the poison row, then attempt approval.
-- ----------------------------------------------------------------
ALTER TABLE public.listing_edits DISABLE TRIGGER listing_edits_validate_field;
INSERT INTO public.listing_edits (id, listing_id, user_id, field_name, new_value, status)
VALUES ('00000000-0008-0000-0000-0000000000e2',
        '00000000-0008-0000-0000-0000000000aa',
        '00000000-0008-0000-0000-000000000001',
        'average_rating', '5.0', 'pending');
ALTER TABLE public.listing_edits ENABLE TRIGGER listing_edits_validate_field;

SELECT throws_ok(
  $$UPDATE public.listing_edits SET status = 'approved'
    WHERE id = '00000000-0008-0000-0000-0000000000e2'$$,
  '23514',
  'apply_approved_edit: poison row naming average_rating is refused at approval'
);

SELECT is(
  (SELECT average_rating FROM public.listings WHERE id = '00000000-0008-0000-0000-0000000000aa'),
  0::NUMERIC,
  'apply_approved_edit: listing.average_rating untouched by the refused poison edit'
);

-- ----------------------------------------------------------------
-- TEST 5: a non-admin CANNOT self-escalate user_type via direct update
-- (prevent_privilege_self_escalation)
-- ----------------------------------------------------------------
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0008-0000-0000-000000000001', true);

SELECT throws_ok(
  $$UPDATE public.users SET user_type = 'admin'
    WHERE id = '00000000-0008-0000-0000-000000000001'$$,
  NULL,
  'prevent_privilege_self_escalation: non-admin self-promote to admin is blocked'
);

-- reputation is equally guarded
SELECT throws_ok(
  $$UPDATE public.users SET reputation_score = 999999
    WHERE id = '00000000-0008-0000-0000-000000000001'$$,
  NULL,
  'prevent_privilege_self_escalation: non-admin self-bump of reputation_score is blocked'
);

-- ----------------------------------------------------------------
-- TEST 6: an ordinary profile edit (display_name) still passes
-- ----------------------------------------------------------------
SELECT lives_ok(
  $$UPDATE public.users SET display_name = 'New Name'
    WHERE id = '00000000-0008-0000-0000-000000000001'$$,
  'prevent_privilege_self_escalation: non-privileged profile fields remain editable'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
