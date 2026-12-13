-- mobile/db/fix_admin_select_anon_401.sql — SECURITY/RELIABILITY: remove the anon-401
-- landmine from three admin-facing SELECT policies. Idempotent.
--
-- Same class as the photo-table fix (review_photo_moderation.sql / listing_photo_moderation.sql):
-- these SELECT policies are TO public (the default) yet call private.is_admin, and the `anon`
-- role has NO EXECUTE on private.is_admin / USAGE on schema private. Postgres does not
-- guarantee it short-circuits the OR before the function, so ANY anonymous SELECT of these
-- tables throws 42501 "permission denied for function is_admin". Today every app read of
-- them runs under an authenticated admin/reporter session (low blast radius), but it is a
-- live landmine: the first anon/SSR/PostgREST-embed path that touches one 401s the whole
-- query. These three tables are NOT public by design (content_reports = reporter's own +
-- admin; moderation_log = admin only; listing_suggestions = suggester's own + admin), so the
-- correct fix is to scope the policy TO authenticated — anon then simply matches no SELECT
-- policy and sees nothing (a clean empty 200), and never evaluates is_admin.

-- content_reports (content_moderation.sql) — reporter sees own, admin sees all.
DROP POLICY IF EXISTS content_reports_select ON public.content_reports;
CREATE POLICY content_reports_select ON public.content_reports
  FOR SELECT TO authenticated
  USING (reporter_id = auth.uid() OR private.is_admin(auth.uid()));

-- moderation_log (moderation_log.sql) — admin only.
DROP POLICY IF EXISTS moderation_log_select_admin ON public.moderation_log;
CREATE POLICY moderation_log_select_admin ON public.moderation_log
  FOR SELECT TO authenticated
  USING (private.is_admin(auth.uid()));

-- listing_suggestions (listing_suggestions.sql) — suggester sees own, admin sees all.
DROP POLICY IF EXISTS listing_suggestions_select ON public.listing_suggestions;
CREATE POLICY listing_suggestions_select ON public.listing_suggestions
  FOR SELECT TO authenticated
  USING (suggested_by = auth.uid() OR private.is_admin(auth.uid()));
