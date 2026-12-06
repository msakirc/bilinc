-- pgTAP: the self-escalation guard now covers the new privileged columns (structural — proves the
-- guard function references record_state/evidence_tier/match_confidence). Runtime forge-block (a
-- non-admin 'authenticated' UPDATE raises) is proven via the JWT harness at apply time, since it needs
-- auth.uid() = the row owner, which the postgres harness can't set cleanly.
BEGIN;
SELECT plan(3);
SELECT ok( (SELECT bool_or(pg_get_functiondef(oid) LIKE '%record_state%')
            FROM pg_proc WHERE proname='prevent_fact_privileged_self_write'),
           'guard references record_state');
SELECT ok( (SELECT bool_or(pg_get_functiondef(oid) LIKE '%evidence_tier%')
            FROM pg_proc WHERE proname='prevent_fact_privileged_self_write'),
           'guard references evidence_tier');
SELECT ok( (SELECT bool_or(pg_get_functiondef(oid) LIKE '%match_confidence%')
            FROM pg_proc WHERE proname='prevent_fact_privileged_self_write'),
           'guard references match_confidence');
SELECT * FROM finish();
ROLLBACK;
