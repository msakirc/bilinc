-- pgTAP: backfill mapping. Uses the real system user (SYSTEM_UID exists) + a real non-system user +
-- a real listing (populated DB). Rolls back. Run AFTER ledger_01/02; runs ledger_03 inline.
BEGIN;
SELECT plan(4);

-- seed three facts (rolled back): verified ministry, needs_review ministry, user-origin
INSERT INTO public.facts (id, listing_id, statement, category, verification_status, user_id, truth_guarantee)
VALUES
 ('11111111-0000-0000-0000-000000000001',(SELECT id FROM public.listings LIMIT 1),'s1','safety','verified','00000000-0000-0000-0000-000000000001', true),
 ('11111111-0000-0000-0000-000000000002',(SELECT id FROM public.listings LIMIT 1),'s2','health','needs_review','00000000-0000-0000-0000-000000000001', false),
 ('11111111-0000-0000-0000-000000000003',(SELECT id FROM public.listings LIMIT 1),'s3','other','verified',
   (SELECT id FROM public.users WHERE id <> '00000000-0000-0000-0000-000000000001'::uuid LIMIT 1), true);

\ir ../ledger_03_backfill.sql

SELECT is(record_state,'active','verified ministry -> active')
  FROM public.facts WHERE id='11111111-0000-0000-0000-000000000001';
SELECT is(record_state,'archived','needs_review ministry -> archived (hidden)')
  FROM public.facts WHERE id='11111111-0000-0000-0000-000000000002';
SELECT is(record_state,'archived','user-origin -> archived')
  FROM public.facts WHERE id='11111111-0000-0000-0000-000000000003';
SELECT is(consequence_category,'general','legacy other -> general')
  FROM public.facts WHERE id='11111111-0000-0000-0000-000000000003';

SELECT * FROM finish();
ROLLBACK;
