-- pgTAP: evidence_tier denorm from record_sources (strongest wins). Runs under any harness. Rolls back.
BEGIN;
SELECT plan(3);
INSERT INTO public.facts (id, listing_id, statement, category, verification_status, user_id)
VALUES ('33333333-0000-0000-0000-000000000001',(SELECT id FROM public.listings LIMIT 1),
        's','safety','verified','00000000-0000-0000-0000-000000000001');

SELECT is(evidence_tier, NULL, 'no sources -> NULL tier (stays non-public)')
  FROM public.facts WHERE id='33333333-0000-0000-0000-000000000001';

INSERT INTO public.record_sources (record_id, source, source_type, external_key)
VALUES ('33333333-0000-0000-0000-000000000001','reklam','official_record','k1');
SELECT is(evidence_tier,'official_record','single official_record source')
  FROM public.facts WHERE id='33333333-0000-0000-0000-000000000001';

INSERT INTO public.record_sources (record_id, source, source_type, external_key)
VALUES ('33333333-0000-0000-0000-000000000001','rekabet','adjudicated_official','k2');
SELECT is(evidence_tier,'adjudicated_official','strongest tier wins')
  FROM public.facts WHERE id='33333333-0000-0000-0000-000000000001';
SELECT * FROM finish();
ROLLBACK;
