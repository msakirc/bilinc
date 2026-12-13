-- edit_lock_after_vote.sql
-- Policy B: a review/fact is editable only until it receives its first community vote.
-- RLS (reviews_update_own / facts_update_own) only checks ownership, not vote-state,
-- so the lock is enforced here. Idempotent. SECURITY INVOKER (the default): the vote
-- tables are world-readable (review_votes_select_public / fact_checks_select_public /
-- fact_votes_select_public, USING (true)), so an INVOKER existence check sees every
-- vote row. Apply before going live; depends only on tables.sql.

-- ── Reviews ────────────────────────────────────────────────────────────────
-- Fire only when an author-editable column actually changes, so the helpful_count
-- denormalization and admin moderation (status / is_flagged) never trip the guard.
CREATE OR REPLACE FUNCTION private.reject_review_edit_after_vote()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF (NEW.rating  IS DISTINCT FROM OLD.rating
   OR NEW.content IS DISTINCT FROM OLD.content
   OR NEW.title   IS DISTINCT FROM OLD.title)
   AND EXISTS (SELECT 1 FROM public.review_votes WHERE review_id = OLD.id) THEN
    RAISE EXCEPTION 'review_locked: cannot edit content after it has received votes'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS reviews_lock_after_vote ON public.reviews;
CREATE TRIGGER reviews_lock_after_vote
  BEFORE UPDATE ON public.reviews
  FOR EACH ROW EXECUTE FUNCTION private.reject_review_edit_after_vote();

-- ── Facts ──────────────────────────────────────────────────────────────────
-- Guard statement/category changes once the fact has left 'pending' OR has any
-- verification (fact_checks) or helpful (fact_votes) vote. verification_status and
-- helpful_count updates don't touch statement/category, so they pass freely.
CREATE OR REPLACE FUNCTION private.reject_fact_edit_after_vote()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF (NEW.statement IS DISTINCT FROM OLD.statement
   OR NEW.category  IS DISTINCT FROM OLD.category)
   AND (OLD.verification_status <> 'pending'
     OR EXISTS (SELECT 1 FROM public.fact_checks WHERE fact_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.fact_votes  WHERE fact_id = OLD.id)) THEN
    RAISE EXCEPTION 'fact_locked: cannot edit statement after votes or verification'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS facts_lock_after_vote ON public.facts;
CREATE TRIGGER facts_lock_after_vote
  BEFORE UPDATE ON public.facts
  FOR EACH ROW EXECUTE FUNCTION private.reject_fact_edit_after_vote();
