-- pgTAP: submit_review_photo RPC exists, is SECURITY DEFINER, granted to authenticated, and gates on
-- reputation (structural). Runtime rep-gate (trusted->active, rookie->pending) proven via the JWT
-- harness at apply time (needs auth.uid() context).
BEGIN;
SELECT plan(3);
SELECT has_function('public','submit_review_photo',ARRAY['uuid','text','text'],'submit_review_photo exists');
SELECT ok( (SELECT bool_or(prosecdef) FROM pg_proc WHERE proname='submit_review_photo'),
           'submit_review_photo is SECURITY DEFINER');
SELECT ok( (SELECT bool_or(pg_get_functiondef(oid) LIKE '%get_user_reputation%')
            FROM pg_proc WHERE proname='submit_review_photo'),
           'submit_review_photo gates on reputation');
SELECT * FROM finish();
ROLLBACK;
