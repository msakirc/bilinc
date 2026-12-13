-- pgTAP: fact_checks vote CHECK widened to accept 'corroborate' AND still accept the legacy values
-- (additive-then-narrow). Structural on the constraint definition (avoids FK/unique fixtures).
BEGIN;
SELECT plan(2);
SELECT is( (SELECT count(*)::int FROM pg_constraint
            WHERE conname='fact_checks_vote_check'
              AND pg_get_constraintdef(oid) LIKE '%corroborate%'),
           1, 'vote CHECK now allows corroborate');
SELECT is( (SELECT count(*)::int FROM pg_constraint
            WHERE conname='fact_checks_vote_check'
              AND pg_get_constraintdef(oid) LIKE '%verify%'),
           1, 'vote CHECK still allows legacy verify');
SELECT * FROM finish();
ROLLBACK;
