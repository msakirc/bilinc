-- mobile/db/ledger_08_signals_check.sql
-- Evidence-ledger M1. Reframe fact_checks votes as corroborate/dispute signals (never resolve to
-- true/false). Additive-then-narrow: WIDEN the vote CHECK to a superset now (accepts legacy +
-- 'corroborate'); narrow to the final set in M3 after clients migrate. Never swap a live CHECK
-- (would throw check_violation on existing rows). Idempotent.
--
-- NOTE: fact_votes is a *helpfulness* table (vote_type IN ('helpful','not_helpful')) — it has no
-- verify/dispute vote value, so there is nothing to widen there. Only fact_checks changes.
ALTER TABLE public.fact_checks DROP CONSTRAINT IF EXISTS fact_checks_vote_check;
ALTER TABLE public.fact_checks ADD CONSTRAINT fact_checks_vote_check
  CHECK (vote IN ('verify','dispute','needs_evidence','corroborate'));
