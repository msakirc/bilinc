-- =====================================================
-- E2E FIXTURE — TEST PROJECT ONLY (<test-project-ref>)
-- =====================================================
-- Purpose: seed a VERIFIED OWNER claim for the `e2e_trusted` test user on the
-- "Test Kafe" seed listing, so the flow-38 owner-reply HAPPY path (a verified
-- business owner posts / edits the single shared reply on a review or fact)
-- becomes automatable by Maestro. Maestro cannot create this state itself —
-- ownership needs a listing_claims row with status='verified', which the
-- self-write guard + RLS deliberately forbid end users from forging.
--
-- The flow-38 NEGATIVE path (a non-owner sees no reply control) needs NOTHING
-- from this file and already runs green.
--
-- ⛔ DO NOT APPLY TO PRODUCTION (kofx). This grants business ownership of the
--    "Test Kafe" listing to a test account. It is, however, INERT on prod by
--    construction: prod has no `e2e_trusted` user, so the INSERT...SELECT below
--    matches zero rows and does nothing. The same guard makes it inert on any
--    DB lacking BOTH the 'Test Kafe' business listing AND the e2e_trusted user.
--
-- Run as service_role / postgres (e.g. via the Supabase Management API
-- /database/query, or the SQL editor). The listing_claims BEFORE-UPDATE guard
-- (fix_listing_claims_self_writes.sql) and the self-insert RLS both block the
-- `authenticated` role from writing role/status — service_role bypasses RLS.
--
-- Idempotent: re-running is a no-op. The NOT EXISTS guard mirrors the partial
-- unique index idx_claims_verified_owner (one verified owner per listing), so a
-- second run neither duplicates nor errors, and never overwrites an existing
-- verified owner (if some other user already owns the listing, this is a no-op
-- and the final SELECT will show that user instead of e2e_trusted).
--
-- Undo (test only):
--   DELETE FROM public.listing_claims c
--   USING public.listings l, public.users u
--   WHERE c.listing_id = l.id AND c.user_id = u.id
--     AND l.name = 'Test Kafe' AND u.username = 'e2e_trusted'
--     AND c.status = 'verified' AND c.role = 'owner';
-- =====================================================

INSERT INTO public.listing_claims
  (listing_id, user_id, role, status,
   verification_method, verification_notes,
   verified_by, verified_at, requested_at, expires_at)
SELECT
  l.id, u.id, 'owner', 'verified',
  'admin', 'E2E fixture: flow-38 owner-reply happy path (_e2e_owner_reply_seed.sql)',
  u.id, NOW(), NOW(), NULL          -- expires_at NULL => never expires => gate stays open
FROM public.listings l
CROSS JOIN public.users u
WHERE l.name = 'Test Kafe'
  AND l.entity_type = 'business'
  AND u.username = 'e2e_trusted'
  -- respect the single-verified-owner partial unique index; no clobber, idempotent
  AND NOT EXISTS (
    SELECT 1 FROM public.listing_claims c
    WHERE c.listing_id = l.id
      AND c.status = 'verified'
      AND c.role = 'owner'
  );

-- Verification — expect one row: Test Kafe / e2e_trusted / owner / verified / gate_passes = t
SELECT
  l.name                                  AS listing,
  u.username                              AS owner,
  c.role,
  c.status,
  c.expires_at,
  public.user_owns_listing(u.id, l.id)    AS gate_passes  -- the exact gate the app + RLS read
FROM public.listing_claims c
JOIN public.listings l ON l.id = c.listing_id
JOIN public.users    u ON u.id = c.user_id
WHERE l.name = 'Test Kafe'
  AND l.entity_type = 'business'
  AND u.username = 'e2e_trusted'
  AND c.status = 'verified'
  AND c.role = 'owner';
