-- mobile/db/push_tokens.sql — Expo push-token registry + server-side notification
-- preferences. Powers the `push-notify` Supabase Edge Function (delivery) and the
-- mobile Bildirim Tercihleri screen (prefs). Idempotent. Run after tables.sql.
--
-- Trust model: a client may only read/write ITS OWN rows (RLS pins to auth.uid()).
-- The Edge Function reads across users via the service_role key, which bypasses RLS.

-- =====================================================
-- PUSH TOKENS (one row per physical device token)
-- =====================================================
-- token is the natural PK: an Expo push token is unique per app install. On
-- re-login on the same install the token is unchanged; the client upserts
-- (onConflict = token) to refresh platform/updated_at. Sign-out deletes the row
-- (DatabaseService.removePushToken) so a logged-out device stops receiving push.
CREATE TABLE IF NOT EXISTS public.user_push_tokens (
  token      TEXT PRIMARY KEY,
  user_id    UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  platform   TEXT NOT NULL CHECK (platform IN ('ios', 'android', 'web')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_push_tokens_user ON public.user_push_tokens(user_id);

-- Keep updated_at current when an upsert refreshes an existing token row.
CREATE OR REPLACE FUNCTION public.touch_push_token_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_touch_user_push_tokens ON public.user_push_tokens;
CREATE TRIGGER trg_touch_user_push_tokens
  BEFORE UPDATE ON public.user_push_tokens
  FOR EACH ROW EXECUTE FUNCTION public.touch_push_token_updated_at();

ALTER TABLE public.user_push_tokens ENABLE ROW LEVEL SECURITY;

-- A user fully owns their own token rows and nothing else. UPDATE is pinned on
-- BOTH the existing row (USING) and the new row (WITH CHECK) so a client can
-- never reassign another user's token to itself.
DROP POLICY IF EXISTS user_push_tokens_select_own ON public.user_push_tokens;
CREATE POLICY user_push_tokens_select_own ON public.user_push_tokens
  FOR SELECT USING (user_id = auth.uid());
DROP POLICY IF EXISTS user_push_tokens_insert_own ON public.user_push_tokens;
CREATE POLICY user_push_tokens_insert_own ON public.user_push_tokens
  FOR INSERT WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS user_push_tokens_update_own ON public.user_push_tokens;
CREATE POLICY user_push_tokens_update_own ON public.user_push_tokens
  FOR UPDATE USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS user_push_tokens_delete_own ON public.user_push_tokens;
CREATE POLICY user_push_tokens_delete_own ON public.user_push_tokens
  FOR DELETE USING (user_id = auth.uid());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_push_tokens TO authenticated;

-- =====================================================
-- NOTIFICATION PREFERENCES (one row per user)
-- =====================================================
-- Absence of a row = all-on (the DB defaults). The send path fails OPEN: a
-- missing row must never silently drop delivery (see logic.ts prefAllows).
CREATE TABLE IF NOT EXISTS public.user_notification_prefs (
  user_id            UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  new_reviews        BOOLEAN NOT NULL DEFAULT true,
  fact_verifications BOOLEAN NOT NULL DEFAULT true,
  vote_notifications BOOLEAN NOT NULL DEFAULT true,
  system_updates     BOOLEAN NOT NULL DEFAULT true,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_touch_user_notification_prefs ON public.user_notification_prefs;
CREATE TRIGGER trg_touch_user_notification_prefs
  BEFORE UPDATE ON public.user_notification_prefs
  FOR EACH ROW EXECUTE FUNCTION public.touch_push_token_updated_at();

ALTER TABLE public.user_notification_prefs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_notification_prefs_select_own ON public.user_notification_prefs;
CREATE POLICY user_notification_prefs_select_own ON public.user_notification_prefs
  FOR SELECT USING (user_id = auth.uid());
DROP POLICY IF EXISTS user_notification_prefs_insert_own ON public.user_notification_prefs;
CREATE POLICY user_notification_prefs_insert_own ON public.user_notification_prefs
  FOR INSERT WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS user_notification_prefs_update_own ON public.user_notification_prefs;
CREATE POLICY user_notification_prefs_update_own ON public.user_notification_prefs
  FOR UPDATE USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

GRANT SELECT, INSERT, UPDATE ON public.user_notification_prefs TO authenticated;
