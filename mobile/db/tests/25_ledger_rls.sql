-- pgTAP: public-read allowlist policy exists with a record_state predicate (structural).
-- Runtime proof (anon sees active/disputed only, NOT archived/removed) is done via the non-superuser
-- JWT harness at apply time (mgmt API runs as postgres and BYPASSES RLS).
BEGIN;
SELECT plan(2);
SELECT is(
  (SELECT count(*)::int FROM pg_policies
   WHERE tablename='facts' AND policyname='facts_select_public_ledger' AND qual LIKE '%record_state%'),
  1, 'facts_select_public_ledger allowlist policy exists on record_state');
SELECT is(
  (SELECT count(*)::int FROM pg_policies
   WHERE tablename='record_sources' AND policyname='record_sources_select_public'),
  1, 'record_sources public-read policy exists');
SELECT * FROM finish();
ROLLBACK;
