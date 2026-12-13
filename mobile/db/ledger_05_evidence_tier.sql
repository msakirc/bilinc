-- mobile/db/ledger_05_evidence_tier.sql
-- Evidence-ledger M1. Trigger-maintained denorm of facts.evidence_tier = strongest source_type on
-- the record (adjudicated_official > official_record). A record with NO source row keeps NULL tier
-- and therefore never becomes public (belt-and-suspenders with the record_state allowlist). Fires on
-- record_sources I/U/D. Idempotent.
CREATE OR REPLACE FUNCTION public.ledger_recompute_evidence_tier()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE rid uuid; best text;
BEGIN
  rid := COALESCE(NEW.record_id, OLD.record_id);
  SELECT CASE
           WHEN bool_or(source_type = 'adjudicated_official') THEN 'adjudicated_official'
           WHEN bool_or(source_type = 'official_record')      THEN 'official_record'
           ELSE NULL END
    INTO best
    FROM public.record_sources WHERE record_id = rid;
  UPDATE public.facts SET evidence_tier = best WHERE id = rid;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_ledger_evidence_tier ON public.record_sources;
CREATE TRIGGER trg_ledger_evidence_tier
  AFTER INSERT OR UPDATE OR DELETE ON public.record_sources
  FOR EACH ROW EXECUTE FUNCTION public.ledger_recompute_evidence_tier();

CREATE INDEX IF NOT EXISTS idx_facts_evidence_tier ON public.facts(evidence_tier);
