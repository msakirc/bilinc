-- ================================================================
-- owner_responses_coowner_edit.sql
-- CO-OWNER EDIT for business replies (review_responses / fact_responses).
-- ================================================================
-- There is one reply per item (UNIQUE review_id / fact_id) and it is the
-- BUSINESS's voice, not an individual's. With company->branch ownership two
-- users can both be verified owners of one listing, yet the original
-- *_update_own policies gated UPDATE on auth.uid() = user_id (the FIRST
-- author). So a co-owner editing another owner's reply hit RLS and the app
-- surfaced a generic "couldn't post" error (handoff
-- 2026-06-27-owner-reply-followups-handoff.md item 4 — product decision:
-- relax it).
--
-- New UPDATE policy:
--   USING      = caller is a verified owner of the listing (can target any
--                owner's reply row on a listing they own).
--   WITH CHECK = the edited row is attributed to the caller AND the caller
--                owns the listing. The mobile/web upsert payloads already set
--                user_id = current user, so this is "last editor owns it" and
--                an owner cannot forge the reply onto someone else's user_id.
--
-- DELETE stays author-only (delete is destructive — only the author removes
-- their reply). INSERT is unchanged (verified owner, self-attributed).
--
-- Policy NAME kept as *_update_own (referenced across docs/tests) even though
-- it now means "verified owner", to avoid churn.
--
-- Idempotent (DROP ... IF EXISTS + CREATE). Apply AFTER policies.sql; pairs
-- with db/owner_responses_constraints.sql. Apply before co-owner editing goes
-- live — without it a co-owner's edit is rejected by RLS.
-- ================================================================

DROP POLICY IF EXISTS "review_responses_update_own" ON public.review_responses;
CREATE POLICY "review_responses_update_own" ON public.review_responses
  FOR UPDATE
  USING ( private.user_owns_listing(auth.uid(), listing_id) )
  WITH CHECK (
    auth.uid() = user_id
    AND private.user_owns_listing(auth.uid(), listing_id)
  );

DROP POLICY IF EXISTS "fact_responses_update_own" ON public.fact_responses;
CREATE POLICY "fact_responses_update_own" ON public.fact_responses
  FOR UPDATE
  USING ( private.user_owns_listing(auth.uid(), listing_id) )
  WITH CHECK (
    auth.uid() = user_id
    AND private.user_owns_listing(auth.uid(), listing_id)
  );
