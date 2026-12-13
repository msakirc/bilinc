-- mobile/db/tests/20_ledger_columns.sql
BEGIN;
SELECT plan(10);
SELECT has_column('public','facts','record_state', 'facts.record_state exists');
SELECT has_column('public','facts','consequence_category','facts.consequence_category exists');
SELECT has_column('public','facts','evidence_tier','facts.evidence_tier exists');
SELECT has_column('public','facts','match_confidence','facts.match_confidence exists');
SELECT has_column('public','reviews','review_aspect','reviews.review_aspect exists');
SELECT has_column('public','reviews','aspect_sentiment','reviews.aspect_sentiment exists');
SELECT col_has_check('public','facts','record_state','record_state has CHECK');
SELECT col_has_check('public','facts','consequence_category','consequence_category has CHECK');
SELECT col_has_check('public','reviews','review_aspect','review_aspect has CHECK');
SELECT has_column('public','facts','verification_status','legacy verification_status still present');
SELECT * FROM finish();
ROLLBACK;
