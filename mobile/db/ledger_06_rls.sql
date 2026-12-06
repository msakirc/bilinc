-- mobile/db/ledger_06_rls.sql
-- Evidence-ledger M1. Additive public-read policy for facts keyed on the new record_state ALLOWLIST
-- (active/disputed only — fails closed on archived/removed and on any future/NULL state, unlike a
-- NOT-IN blocklist). The legacy `verification_status != 'retracted'` policy stays through M2 (RLS
-- policies are permissive/OR); during M2 clients switch their WHERE filters to record_state so this
-- tighter allowlist governs what is requested. M3 drops the legacy policy. Idempotent.
DROP POLICY IF EXISTS facts_select_public_ledger ON public.facts;
CREATE POLICY facts_select_public_ledger ON public.facts
  FOR SELECT TO public
  USING (record_state IN ('active','disputed'));
