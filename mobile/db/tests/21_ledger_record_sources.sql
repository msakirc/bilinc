-- pgTAP: record_sources structure + machine-write-only posture. Runs under any harness.
BEGIN;
SELECT plan(6);
SELECT has_table('public','record_sources','record_sources exists');
SELECT col_is_fk('public','record_sources','record_id','record_id is FK');
SELECT has_index('public','record_sources','ux_record_sources_source_extkey','UNIQUE(source,external_key)');
SELECT col_has_check('public','record_sources','source_type','source_type has CHECK');
SELECT is( (SELECT rowsecurity FROM pg_tables WHERE schemaname='public' AND tablename='record_sources'),
           true, 'RLS enabled');
SELECT is( (SELECT count(*)::int FROM pg_policies
            WHERE tablename='record_sources' AND cmd='INSERT' AND 'authenticated' = ANY(roles)),
           0, 'no authenticated INSERT policy (machine-write only)');
SELECT * FROM finish();
ROLLBACK;
