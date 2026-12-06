-- pgTAP: owner-notification enqueue on record insert + first_response_at stamp on owner reply.
-- Triggers are SECURITY DEFINER and fire under any harness. Uses existing listing/users. Rolls back.
BEGIN;
SELECT plan(2);
INSERT INTO public.facts (id, listing_id, statement, category, verification_status, user_id)
VALUES ('55555555-0000-0000-0000-000000000001',(SELECT id FROM public.listings LIMIT 1),
        's','safety','verified','00000000-0000-0000-0000-000000000001');
SELECT is((SELECT count(*)::int FROM public.listing_owner_notifications
           WHERE subject_type='record' AND subject_id='55555555-0000-0000-0000-000000000001'),
          1, 'record insert enqueues owner notification');

INSERT INTO public.fact_responses (fact_id, listing_id, user_id, content)
VALUES ('55555555-0000-0000-0000-000000000001',
        (SELECT listing_id FROM public.facts WHERE id='55555555-0000-0000-0000-000000000001'),
        (SELECT id FROM public.users LIMIT 1), 'yanit');
SELECT isnt((SELECT first_response_at FROM public.listing_owner_notifications
             WHERE subject_type='record' AND subject_id='55555555-0000-0000-0000-000000000001'),
            NULL, 'owner response stamps first_response_at');
SELECT * FROM finish();
ROLLBACK;
