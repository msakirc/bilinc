-- mobile/db/ledger_07_guards.sql
-- Evidence-ledger M1. Extends the live prevent_fact_privileged_self_write (from
-- fix_facts_reviews_rls_selfescalation.sql) to ALSO guard the new privileged columns
-- record_state / evidence_tier / match_confidence, so a normal 'authenticated' user cannot forge a
-- top-tier badge or un-remove their own record via direct PostgREST. Preserves the exact legacy
-- guarded set (verification_status / helpful_count / is_flagged / truth_guarantee) and the live
-- discriminator (current_user='authenticated' + users.user_type<>'admin'); SECURITY INVOKER +
-- SET search_path=public verbatim. The DEFINER denorm/resolver triggers (owned by postgres) +
-- service_role + admin-JWT stay exempt. Idempotent (CREATE OR REPLACE).
-- NOTE (M3): when verification_status/truth_guarantee are dropped, re-CREATE OR REPLACE this function
-- to remove those two OLD/NEW references FIRST, in the same transaction, BEFORE the DROP COLUMN.
CREATE OR REPLACE FUNCTION public.prevent_fact_privileged_self_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  caller_type text;
BEGIN
  IF new.verification_status IS DISTINCT FROM old.verification_status
     OR new.helpful_count    IS DISTINCT FROM old.helpful_count
     OR new.is_flagged       IS DISTINCT FROM old.is_flagged
     OR new.truth_guarantee  IS DISTINCT FROM old.truth_guarantee
     OR new.record_state     IS DISTINCT FROM old.record_state
     OR new.evidence_tier    IS DISTINCT FROM old.evidence_tier
     OR new.match_confidence IS DISTINCT FROM old.match_confidence THEN

    IF current_user = 'authenticated' THEN
      SELECT user_type INTO caller_type FROM public.users WHERE id = auth.uid();
      IF COALESCE(caller_type, '') <> 'admin' THEN
        RAISE EXCEPTION
          'not authorized to modify privileged fact fields (verification_status / helpful_count / is_flagged / truth_guarantee / record_state / evidence_tier / match_confidence)';
      END IF;
    END IF;
  END IF;

  RETURN new;
END;
$$;

-- Trigger already exists (trg_prevent_fact_privileged_self_write); CREATE OR REPLACE of the function
-- is sufficient. Re-assert the trigger defensively (idempotent).
DROP TRIGGER IF EXISTS trg_prevent_fact_privileged_self_write ON public.facts;
CREATE TRIGGER trg_prevent_fact_privileged_self_write
  BEFORE UPDATE ON public.facts
  FOR EACH ROW EXECUTE FUNCTION public.prevent_fact_privileged_self_write();
