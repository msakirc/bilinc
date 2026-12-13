-- mobile/db/harden_ops_functions.sql — lock ops-only functions to service_role.
-- Idempotent. Apply to every project (prod + test).
--
-- refresh_materialized_views() carried a DIRECT anon + authenticated EXECUTE grant
-- (Supabase's blanket "grant execute on all functions in schema public to anon,
-- authenticated" runs against base-schema functions), so ANY unauthenticated caller
-- could POST /rest/v1/rpc/refresh_materialized_views and force a materialized-view
-- refresh — a cheap resource-abuse / DoS vector. It is ops-only tooling: no end-user
-- code path calls it (mobile DatabaseService.refreshMaterializedViews() is defined but
-- unused), and there is no pg_cron job invoking it either. Lock it to service_role.
--
-- NOTE: a plain `REVOKE ... FROM PUBLIC` is NOT enough here — the grant is held
-- directly by anon/authenticated, not only via PUBLIC — so revoke the roles by name.
REVOKE EXECUTE ON FUNCTION public.refresh_materialized_views() FROM anon, authenticated, PUBLIC;
GRANT  EXECUTE ON FUNCTION public.refresh_materialized_views() TO service_role;
