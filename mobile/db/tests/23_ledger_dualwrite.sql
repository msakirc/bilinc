-- pgTAP: BEFORE-UPDATE dual-write verification_status -> record_state. Runs under any harness
-- (the trigger fires regardless of role). Rolls back.
BEGIN;
SELECT plan(2);
INSERT INTO public.facts (id, listing_id, statement, category, verification_status, user_id, record_state, match_confidence)
VALUES ('22222222-0000-0000-0000-000000000001',(SELECT id FROM public.listings LIMIT 1),
        's','safety','needs_review','00000000-0000-0000-0000-000000000001','archived','high');

UPDATE public.facts SET verification_status='verified' WHERE id='22222222-0000-0000-0000-000000000001';
SELECT is(record_state,'active','legacy verified write syncs record_state=active')
  FROM public.facts WHERE id='22222222-0000-0000-0000-000000000001';

UPDATE public.facts SET verification_status='disputed' WHERE id='22222222-0000-0000-0000-000000000001';
SELECT is(record_state,'disputed','legacy disputed write syncs record_state=disputed')
  FROM public.facts WHERE id='22222222-0000-0000-0000-000000000001';
SELECT * FROM finish();
ROLLBACK;
