-- mobile/db/content_moderation.sql — UGC reporting + user blocking. Idempotent.
-- Required for App Store guideline 1.2 (apps with user-generated content must let
-- users report objectionable content AND block abusive users). Run after tables.sql.

-- =====================================================
-- CONTENT REPORTS (report a review or fact)
-- =====================================================
CREATE TABLE IF NOT EXISTS public.content_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  content_type TEXT NOT NULL CHECK (content_type IN ('review', 'fact')),
  content_id UUID NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('spam', 'offensive', 'false_info', 'harassment', 'other')),
  note TEXT CHECK (note IS NULL OR char_length(note) <= 1000),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'reviewed', 'actioned', 'dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- one report per user per piece of content (idempotent re-reports are rejected)
  UNIQUE (reporter_id, content_type, content_id)
);

CREATE INDEX IF NOT EXISTS idx_content_reports_target ON public.content_reports(content_type, content_id);
CREATE INDEX IF NOT EXISTS idx_content_reports_status ON public.content_reports(status) WHERE status = 'pending';

ALTER TABLE public.content_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS content_reports_insert_self ON public.content_reports;
CREATE POLICY content_reports_insert_self ON public.content_reports
  FOR INSERT WITH CHECK (reporter_id = auth.uid());

-- Reporter can see their own reports; admins see all (for the moderation queue).
DROP POLICY IF EXISTS content_reports_select ON public.content_reports;
CREATE POLICY content_reports_select ON public.content_reports
  FOR SELECT USING (reporter_id = auth.uid() OR private.is_admin(auth.uid()));

-- Only admins triage (change status) or remove reports.
DROP POLICY IF EXISTS content_reports_admin_write ON public.content_reports;
CREATE POLICY content_reports_admin_write ON public.content_reports
  FOR UPDATE USING (private.is_admin(auth.uid())) WITH CHECK (private.is_admin(auth.uid()));
DROP POLICY IF EXISTS content_reports_admin_delete ON public.content_reports;
CREATE POLICY content_reports_admin_delete ON public.content_reports
  FOR DELETE USING (private.is_admin(auth.uid()));

GRANT SELECT, INSERT ON public.content_reports TO authenticated;
GRANT UPDATE, DELETE ON public.content_reports TO authenticated; -- gated to admins by RLS

-- =====================================================
-- USER BLOCKS (hide an abusive user's content)
-- =====================================================
CREATE TABLE IF NOT EXISTS public.user_blocks (
  blocker_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  blocked_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);

CREATE INDEX IF NOT EXISTS idx_user_blocks_blocker ON public.user_blocks(blocker_id);

ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;

-- A user fully owns their own block list (read/create/delete), and nothing else.
DROP POLICY IF EXISTS user_blocks_select_own ON public.user_blocks;
CREATE POLICY user_blocks_select_own ON public.user_blocks
  FOR SELECT USING (blocker_id = auth.uid());
DROP POLICY IF EXISTS user_blocks_insert_own ON public.user_blocks;
CREATE POLICY user_blocks_insert_own ON public.user_blocks
  FOR INSERT WITH CHECK (blocker_id = auth.uid());
DROP POLICY IF EXISTS user_blocks_delete_own ON public.user_blocks;
CREATE POLICY user_blocks_delete_own ON public.user_blocks
  FOR DELETE USING (blocker_id = auth.uid());

GRANT SELECT, INSERT, DELETE ON public.user_blocks TO authenticated;
