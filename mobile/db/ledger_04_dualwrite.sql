-- mobile/db/ledger_04_dualwrite.sql
-- Evidence-ledger M1 dual-write. Keeps record_state in sync when legacy code writes
-- verification_status (the existing resolver update_fact_verification_status + any legacy client),
-- so reputation (update_user_reputation reads verification_status) keeps working through M2. The
-- resolver's record_state-only rewrite is deferred to M3.
--
-- BEFORE UPDATE + mutate NEW in-place, single-direction (verification_status -> record_state):
-- issues no second UPDATE, so it cannot recurse against the resolver's AFTER UPDATE or the AFTER
-- enqueue/stats triggers. SECURITY INVOKER (default). Idempotent.
CREATE OR REPLACE FUNCTION public.ledger_sync_record_state()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.verification_status IS DISTINCT FROM OLD.verification_status THEN
    NEW.record_state := CASE
      WHEN NEW.user_id <> '00000000-0000-0000-0000-000000000001'::uuid THEN 'archived'
      WHEN NEW.verification_status = 'verified'  THEN 'active'
      WHEN NEW.verification_status = 'disputed'  THEN 'disputed'
      WHEN NEW.verification_status = 'retracted' THEN 'removed'
      ELSE 'archived' END;
    -- never surface a weak match publicly via a legacy write
    IF NEW.match_confidence = 'weak' AND NEW.record_state = 'active' THEN
      NEW.record_state := 'archived';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_ledger_sync_record_state ON public.facts;
CREATE TRIGGER trg_ledger_sync_record_state
  BEFORE UPDATE ON public.facts
  FOR EACH ROW EXECUTE FUNCTION public.ledger_sync_record_state();
