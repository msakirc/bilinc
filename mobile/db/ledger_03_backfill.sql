-- mobile/db/ledger_03_backfill.sql
-- Evidence-ledger M1 backfill. Idempotent (safe to re-run). Maps legacy columns → new ledger columns.
-- Run AFTER ledger_01_columns.sql. No client reads record_state until M2, so momentary DEFAULT 'active'
-- on ADD is safe; this backfill sets the real values.

-- record_state: user-origin facts (user_id <> SYSTEM_UID) are NOT public Records in Setting B.
-- SYSTEM_UID = 00000000-0000-0000-0000-000000000001 (ministry/system user).
UPDATE public.facts SET record_state = CASE
    WHEN user_id <> '00000000-0000-0000-0000-000000000001'::uuid THEN 'archived'
    WHEN verification_status = 'verified'                        THEN 'active'
    WHEN verification_status = 'disputed'                        THEN 'disputed'
    WHEN verification_status = 'retracted'                       THEN 'removed'
    WHEN verification_status IN ('needs_review','pending')       THEN 'archived'
    ELSE 'archived' END;

-- consequence_category from legacy category (only where not already set).
UPDATE public.facts SET consequence_category = CASE category
    WHEN 'safety' THEN 'safety'
    WHEN 'health' THEN 'health'
    WHEN 'quality' THEN 'quality'
    WHEN 'legal' THEN 'legal'
    WHEN 'environmental' THEN 'environmental'
    WHEN 'abuse' THEN 'safety'
    WHEN 'labor' THEN 'labor'
    WHEN 'ownership' THEN 'general'
    ELSE 'general' END
  WHERE consequence_category IS NULL;

-- match_confidence from legacy truth_guarantee (weak fuzzy ministry match = weak).
UPDATE public.facts SET match_confidence =
    CASE WHEN truth_guarantee IS FALSE THEN 'weak' ELSE 'high' END
  WHERE match_confidence IS NULL;

-- Weak matches must not be public until human-reviewed (risk of imputing a real adjudicated
-- offence to the WRONG named entity). Force any weak+active row back to archived.
UPDATE public.facts SET record_state = 'archived'
  WHERE match_confidence = 'weak' AND record_state = 'active';
