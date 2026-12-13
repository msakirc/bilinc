-- =====================================================
-- MODERATION AUDIT LOG  (idempotent, safe to re-run)
-- =====================================================
-- Accountability trail for admin moderation. Claim decisions already log to
-- claim_audit (decide_claim.sql); everything else — hiding/removing reviews,
-- changing fact verification, listing status, user type/active — was a direct
-- RLS-gated table write with NO record of who did what. For a launch in a legal
-- context (TR), that history matters.
--
-- Implemented as AFTER UPDATE triggers so it captures the change regardless of
-- code path, with zero changes to the admin write paths. Only DIRECT human
-- admin writes are logged (PostgREST role 'authenticated'); system/SECURITY
-- DEFINER churn (vote-driven verification_status, reputation accrual, edit
-- application) runs as another role and is intentionally skipped.
--
-- Run order: AFTER db/tables.sql + db/policies.sql (needs private.is_admin and
-- the moderated tables). See CLAUDE.md.

CREATE TABLE IF NOT EXISTS public.moderation_log (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  entity_type TEXT NOT NULL,          -- 'review' | 'fact' | 'listing' | 'user'
  entity_id   UUID NOT NULL,
  field       TEXT NOT NULL,          -- column that changed
  old_value   TEXT,
  new_value   TEXT,
  actor_id    UUID REFERENCES public.users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_moderation_log_created ON public.moderation_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_moderation_log_entity  ON public.moderation_log(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_moderation_log_actor   ON public.moderation_log(actor_id);

ALTER TABLE public.moderation_log ENABLE ROW LEVEL SECURITY;

-- Admin-only read. Rows are inserted exclusively by the SECURITY DEFINER trigger
-- below, so there is deliberately no INSERT/UPDATE/DELETE policy (the log is
-- append-only and tamper-resistant from the client).
DROP POLICY IF EXISTS "moderation_log_select_admin" ON public.moderation_log;
CREATE POLICY "moderation_log_select_admin" ON public.moderation_log
  FOR SELECT USING (private.is_admin(auth.uid()));

GRANT SELECT ON public.moderation_log TO authenticated;

-- -----------------------------------------------------
-- Generic logger: TG_ARGV[0]=entity_type, TG_ARGV[1]=column name
-- -----------------------------------------------------
CREATE OR REPLACE FUNCTION private.log_moderation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_entity TEXT := TG_ARGV[0];
  v_field  TEXT := TG_ARGV[1];
  v_old    TEXT := to_jsonb(OLD) ->> v_field;
  v_new    TEXT := to_jsonb(NEW) ->> v_field;
BEGIN
  IF current_user = 'authenticated' AND v_old IS DISTINCT FROM v_new THEN
    INSERT INTO public.moderation_log (entity_type, entity_id, field, old_value, new_value, actor_id)
    VALUES (v_entity, NEW.id, v_field, v_old, v_new, auth.uid());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_log_review_status ON public.reviews;
CREATE TRIGGER trg_log_review_status
  AFTER UPDATE OF status ON public.reviews
  FOR EACH ROW EXECUTE FUNCTION private.log_moderation('review', 'status');

DROP TRIGGER IF EXISTS trg_log_fact_status ON public.facts;
CREATE TRIGGER trg_log_fact_status
  AFTER UPDATE OF verification_status ON public.facts
  FOR EACH ROW EXECUTE FUNCTION private.log_moderation('fact', 'verification_status');

DROP TRIGGER IF EXISTS trg_log_listing_status ON public.listings;
CREATE TRIGGER trg_log_listing_status
  AFTER UPDATE OF status ON public.listings
  FOR EACH ROW EXECUTE FUNCTION private.log_moderation('listing', 'status');

DROP TRIGGER IF EXISTS trg_log_user_type ON public.users;
CREATE TRIGGER trg_log_user_type
  AFTER UPDATE OF user_type ON public.users
  FOR EACH ROW EXECUTE FUNCTION private.log_moderation('user', 'user_type');

DROP TRIGGER IF EXISTS trg_log_user_active ON public.users;
CREATE TRIGGER trg_log_user_active
  AFTER UPDATE OF is_active ON public.users
  FOR EACH ROW EXECUTE FUNCTION private.log_moderation('user', 'is_active');
