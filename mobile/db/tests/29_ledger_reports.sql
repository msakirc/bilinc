-- pgTAP: takedown wiring for records (structural — CHECK widened + decide_report has a record branch).
-- Runtime decide_report('hide') requires admin auth.uid(); proven via the JWT harness at apply time.
BEGIN;
SELECT plan(3);
SELECT is( (SELECT count(*)::int FROM pg_constraint
            WHERE conname='content_reports_content_type_check'
              AND pg_get_constraintdef(oid) LIKE '%record%'),
           1, 'content_type CHECK now allows record');
SELECT is( (SELECT count(*)::int FROM pg_constraint
            WHERE conname='content_reports_reason_check'
              AND pg_get_constraintdef(oid) LIKE '%court_order%'),
           1, 'reason CHECK now allows court_order');
SELECT ok( (SELECT bool_or(pg_get_functiondef(oid) LIKE '%record_state%')
            FROM pg_proc WHERE proname='decide_report'),
           'decide_report has a record_state (removed) branch');
SELECT * FROM finish();
ROLLBACK;
