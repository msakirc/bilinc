-- =====================================================
-- SECURITY: owner-response ↔ parent listing consistency
-- =====================================================
-- HOLE CLOSED: the review_responses / fact_responses INSERT+UPDATE RLS only
-- checks `auth.uid() = user_id AND user_owns_listing(auth.uid(), listing_id)`.
-- Nothing ties review_id/fact_id to listing_id. So a verified owner of a cheap
-- listing X could, via the raw PostgREST API, insert a row with
--   { review_id: <a review on victim listing Y>, listing_id: X, user_id: self }
-- The insert passes RLS (they own X, user_id=self), UNIQUE(review_id) then makes
-- it occupy Y's single response slot, and the public embed (which joins on
-- review_id) renders the attacker's text as the "owner response" under a review
-- on Y — cross-listing defacement + slot-squatting (the real owner of Y can no
-- longer reply). Same shape for fact_responses.
--
-- FIX: a BEFORE INSERT OR UPDATE trigger asserting the parent review/fact
-- belongs to the same listing_id as the response row. SECURITY DEFINER so the
-- lookup bypasses RLS on reviews/facts (a hidden/flagged parent must still be
-- validated, not silently treated as "not found" for a legit owner reply).
--
-- Idempotent (CREATE OR REPLACE + DROP TRIGGER IF EXISTS). SECURITY INVOKER
-- callers (the app) that already pair review_id/listing_id correctly are
-- unaffected. Apply to prod + test.
-- =====================================================

CREATE OR REPLACE FUNCTION private.enforce_response_listing_consistency()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  parent_listing UUID;
BEGIN
  IF TG_TABLE_NAME = 'review_responses' THEN
    SELECT listing_id INTO parent_listing FROM public.reviews WHERE id = NEW.review_id;
  ELSIF TG_TABLE_NAME = 'fact_responses' THEN
    SELECT listing_id INTO parent_listing FROM public.facts WHERE id = NEW.fact_id;
  END IF;

  IF parent_listing IS NULL THEN
    RAISE EXCEPTION 'owner response references a non-existent parent on %', TG_TABLE_NAME
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF parent_listing <> NEW.listing_id THEN
    RAISE EXCEPTION
      'owner response listing_id (%) must match the parent''s listing_id (%) on %',
      NEW.listing_id, parent_listing, TG_TABLE_NAME
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_review_responses_listing_consistency ON public.review_responses;
CREATE TRIGGER trg_review_responses_listing_consistency
  BEFORE INSERT OR UPDATE ON public.review_responses
  FOR EACH ROW EXECUTE FUNCTION private.enforce_response_listing_consistency();

DROP TRIGGER IF EXISTS trg_fact_responses_listing_consistency ON public.fact_responses;
CREATE TRIGGER trg_fact_responses_listing_consistency
  BEFORE INSERT OR UPDATE ON public.fact_responses
  FOR EACH ROW EXECUTE FUNCTION private.enforce_response_listing_consistency();
