-- ================================================================
-- owner_responses_constraints.sql
-- ================================================================
-- Server-side length bounds on business-owner responses, so a reply
-- submitted via the raw PostgREST API can't be empty or multi-MB.
-- Mirrors the ugc_constraints.sql pattern for reviews/facts.
--
-- NOTE: the INSERT/UPDATE/DELETE RLS for these tables (verified listing
-- owner only, via private.user_owns_listing) ALREADY lives in policies.sql
-- (review_responses_insert_owner / fact_responses_insert_owner, etc.) and
-- is covered by db/tests/06_responses_rls.sql. This migration only adds the
-- content length guard, which those policies do not enforce.
--
-- Idempotent; apply before going live.
-- ================================================================

ALTER TABLE public.review_responses DROP CONSTRAINT IF EXISTS review_responses_content_len;
ALTER TABLE public.review_responses
  ADD CONSTRAINT review_responses_content_len
  CHECK (char_length(btrim(content)) BETWEEN 1 AND 2000);

ALTER TABLE public.fact_responses DROP CONSTRAINT IF EXISTS fact_responses_content_len;
ALTER TABLE public.fact_responses
  ADD CONSTRAINT fact_responses_content_len
  CHECK (char_length(btrim(content)) BETWEEN 1 AND 2000);
