-- ================================================================
-- 09_self_write_guards.sql — privileged-column self-write guards
-- ================================================================
-- Covers the BEFORE UPDATE SECURITY INVOKER guard triggers that block a row
-- OWNER (role 'authenticated', non-admin) from PATCHing privileged columns via
-- the anon key. The *_update_own / ownership-gated RLS policies authorise the
-- ROW; these triggers authorise the COLUMNS (RLS WITH CHECK cannot see OLD).
--   - facts   / reviews       : db/fix_facts_reviews_rls_selfescalation.sql
--   - subscriptions / listings: db/fix_privileged_self_writes.sql
--   - listing_claims          : db/fix_listing_claims_self_writes.sql
-- (users is covered by 08; this file covers the rest of the class.)
--
-- Pattern: seed each row as postgres (bypassing RLS), then impersonate the
-- owner (SET ROLE authenticated + request.jwt.claim.sub) and assert the forge
-- throws while a legit non-privileged edit on the same row still lives.
--
-- All work wrapped in BEGIN/ROLLBACK.
-- NOTE: run deferred (no local DB / pg_prove here). Execute via db/tests/run.sh
-- against a THROWAWAY Supabase project (never prod) once that infra exists.
-- The same guards were live-proven on prod via rolled-back impersonation
-- (see CLAUDE.md post-launch list + project-security-reliability-todo memory).
-- ================================================================
BEGIN;

SELECT * FROM no_plan();

-- ----------------------------------------------------------------
-- Seed: one consumer user + TWO listings — 'aa' the user CREATED (for the
-- listings-guard test, which needs listings_update_creator to authorise the
-- row) and 'ab' the user did NOT create (the review/fact live there, because
-- prevent_self_review forbids reviewing a listing you created). Plus the rows
-- the user owns on each guarded table.
-- ----------------------------------------------------------------
INSERT INTO auth.users (id, email, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, is_super_admin, encrypted_password, aud, role)
VALUES
  ('00000000-0009-0000-0000-000000000001',
   'guard_user@test.internal', NOW(), NOW(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
   false, crypt('pw', gen_salt('bf')), 'authenticated', 'authenticated');

INSERT INTO public.users (id, username, user_type, reputation_score, credibility_level, is_active)
VALUES ('00000000-0009-0000-0000-000000000001', 'guard_user', 'consumer', 150, 'contributor', true);

INSERT INTO public.listings (id, slug, name, entity_type, city_code, status, created_by)
VALUES
  ('00000000-0009-0000-0000-0000000000aa', 'guard-biz',   'Guard Test Biz',   'business', '34', 'active',
   '00000000-0009-0000-0000-000000000001'),
  ('00000000-0009-0000-0000-0000000000ab', 'guard-biz-2', 'Guard Test Biz 2', 'business', '34', 'active',
   NULL);

-- review + fact are seeded already-flagged (is_flagged=true) so the "self-unflag"
-- assertion below is a REAL value change the guard must catch — setting
-- is_flagged=false on an already-false row is a no-op the guard correctly ignores.
INSERT INTO public.reviews (id, listing_id, user_id, rating, content, is_flagged)
VALUES ('00000000-0009-0000-0000-0000000000d1',
        '00000000-0009-0000-0000-0000000000ab',
        '00000000-0009-0000-0000-000000000001', 4, 'A perfectly ordinary review.', true);

INSERT INTO public.facts (id, listing_id, user_id, category, statement, is_flagged)
VALUES ('00000000-0009-0000-0000-0000000000f1',
        '00000000-0009-0000-0000-0000000000ab',
        '00000000-0009-0000-0000-000000000001', 'safety', 'A claim awaiting verification.', true);

INSERT INTO public.subscriptions (id, user_id, tier)
VALUES ('00000000-0009-0000-0000-0000000000e1',
        '00000000-0009-0000-0000-000000000001', 'free');

INSERT INTO public.listing_claims (id, listing_id, user_id, role, status)
VALUES ('00000000-0009-0000-0000-0000000000c1',
        '00000000-0009-0000-0000-0000000000aa',
        '00000000-0009-0000-0000-000000000001', 'manager', 'pending');

-- Become the row owner for every assertion below.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0009-0000-0000-000000000001', true);

-- ── facts ───────────────────────────────────────────────────────
SELECT throws_ok(
  $$UPDATE public.facts SET verification_status = 'verified'
    WHERE id = '00000000-0009-0000-0000-0000000000f1'$$,
  NULL,
  'facts guard: owner cannot forge verification_status=verified (fake verified badge)'
);
SELECT throws_ok(
  $$UPDATE public.facts SET is_flagged = false
    WHERE id = '00000000-0009-0000-0000-0000000000f1'$$,
  NULL,
  'facts guard: owner cannot self-unflag (is_flagged)'
);
SELECT throws_ok(
  $$UPDATE public.facts SET helpful_count = 9999
    WHERE id = '00000000-0009-0000-0000-0000000000f1'$$,
  NULL,
  'facts guard: owner cannot inflate helpful_count'
);

-- ── reviews ─────────────────────────────────────────────────────
SELECT throws_ok(
  $$UPDATE public.reviews SET is_flagged = false
    WHERE id = '00000000-0009-0000-0000-0000000000d1'$$,
  NULL,
  'reviews guard: owner cannot self-unflag (is_flagged)'
);
SELECT throws_ok(
  $$UPDATE public.reviews SET helpful_count = 9999
    WHERE id = '00000000-0009-0000-0000-0000000000d1'$$,
  NULL,
  'reviews guard: owner cannot inflate helpful_count'
);
-- Legit author edit on a non-guarded column (no votes yet → edit-lock idle).
SELECT lives_ok(
  $$UPDATE public.reviews SET content = 'Edited body, still mine.'
    WHERE id = '00000000-0009-0000-0000-0000000000d1'$$,
  'reviews guard: author may still edit content (non-privileged column)'
);

-- ── subscriptions ───────────────────────────────────────────────
SELECT throws_ok(
  $$UPDATE public.subscriptions SET tier = 'enterprise', status = 'active'
    WHERE id = '00000000-0009-0000-0000-0000000000e1'$$,
  NULL,
  'subscriptions guard: owner cannot forge a paid tier/status (revenue)'
);

-- ── listings ────────────────────────────────────────────────────
SELECT throws_ok(
  $$UPDATE public.listings SET average_rating = 5.0
    WHERE id = '00000000-0009-0000-0000-0000000000aa'$$,
  NULL,
  'listings guard: creator cannot forge average_rating'
);
SELECT throws_ok(
  $$UPDATE public.listings SET status = 'inactive'
    WHERE id = '00000000-0009-0000-0000-0000000000aa'$$,
  NULL,
  'listings guard: creator cannot flip status'
);
SELECT throws_ok(
  $$UPDATE public.listings SET merged_into_id = '00000000-0009-0000-0000-0000000000aa'
    WHERE id = '00000000-0009-0000-0000-0000000000aa'$$,
  NULL,
  'listings guard: creator cannot redirect via merged_into_id'
);
SELECT lives_ok(
  $$UPDATE public.listings SET name = 'Renamed by creator'
    WHERE id = '00000000-0009-0000-0000-0000000000aa'$$,
  'listings guard: creator may still edit name (non-privileged column)'
);

-- ── listing_claims ──────────────────────────────────────────────
SELECT throws_ok(
  $$UPDATE public.listing_claims SET role = 'owner'
    WHERE id = '00000000-0009-0000-0000-0000000000c1'$$,
  NULL,
  'listing_claims guard: owner cannot forge role=owner on own pending claim (branch takeover)'
);
SELECT throws_ok(
  $$UPDATE public.listing_claims SET status = 'verified'
    WHERE id = '00000000-0009-0000-0000-0000000000c1'$$,
  NULL,
  'listing_claims guard: owner cannot self-verify (guard + RLS WITH CHECK)'
);
SELECT lives_ok(
  $$UPDATE public.listing_claims SET verification_document_url = 'guard-user/proof.jpg'
    WHERE id = '00000000-0009-0000-0000-0000000000c1'$$,
  'listing_claims guard: owner may still attach proof while pending (submission field)'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
