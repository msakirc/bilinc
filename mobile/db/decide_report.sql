-- mobile/db/decide_report.sql — atomic content-report decision RPC.
-- Run AFTER content_moderation.sql (needs public.content_reports) and after the
-- self-escalation/admin hardening so private.is_admin exists. Idempotent.
--
-- NOTE on auto-hide: an earlier draft auto-flagged content at N distinct reports.
-- That was REMOVED: is_flagged=true is a public-visibility gate (every public
-- read path on web + mobile filters is_flagged=false), so auto-flagging would let
-- ~3 sockpuppet accounts silently hide a true review/fact (incl. ministry safety
-- facts via a direct API insert) with zero admin review, and a later 'dismiss'
-- could not restore visibility. The admin reports queue (/yonetim/bildirimler)
-- already surfaces reported content for manual triage, so auto-hide is both
-- unnecessary and unsafe at launch. If reintroduced, it must be reputation-weighted
-- and paired with a restore-on-dismiss path.

-- ---------------------------------------------------------------------------
-- Atomic admin decision RPC
-- Hides the offending content AND resolves the report(s) in one transaction, so a
-- partial failure can't leave content hidden with the report still 'pending'
-- (or vice-versa). Mirrors the public.decide_claim pattern: defined in `public`
-- so PostgREST exposes it, safety from the in-body is_admin guard (NOT obscurity).
--   p_action = 'hide'    -> review.status='removed' / fact.verification_status='retracted'
--                           + ALL pending reports for that content -> 'actioned'
--   p_action = 'dismiss' -> this report -> 'dismissed' (content untouched)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.decide_report(p_report UUID, p_action TEXT)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
DECLARE v_type TEXT; v_content UUID;
BEGIN
  IF NOT private.is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_action NOT IN ('hide', 'dismiss') THEN
    RAISE EXCEPTION 'invalid action: %', p_action USING ERRCODE = '22023';
  END IF;

  SELECT content_type, content_id INTO v_type, v_content
    FROM public.content_reports WHERE id = p_report FOR UPDATE;
  IF v_type IS NULL THEN
    RAISE EXCEPTION 'report not found' USING ERRCODE = 'P0002';
  END IF;

  IF p_action = 'hide' THEN
    IF v_type = 'review' THEN
      UPDATE public.reviews SET status = 'removed', is_flagged = false WHERE id = v_content;
    ELSE
      UPDATE public.facts SET verification_status = 'retracted', is_flagged = false WHERE id = v_content;
    END IF;
    -- Resolve every open report against this content, not just the one clicked.
    UPDATE public.content_reports SET status = 'actioned'
      WHERE content_type = v_type AND content_id = v_content AND status = 'pending';
  ELSE
    -- Guard on status='pending': a 'hide' on sibling reports for the same content
    -- already resolves ALL of them to 'actioned'. Without this guard, dismissing a
    -- stale (already-actioned) row from an un-refreshed admin queue would flip a
    -- correct 'actioned' record back to 'dismissed', corrupting the audit trail.
    UPDATE public.content_reports SET status = 'dismissed'
      WHERE id = p_report AND status = 'pending';
  END IF;
END $$;

-- Postgres auto-grants EXECUTE to PUBLIC on a new function; revoke that so only
-- authenticated callers reach the function (the in-body is_admin guard then
-- gates to admins). Least privilege — anon should not be able to invoke it at all.
-- Revoke anon BY NAME too (not only via PUBLIC): if a blanket "grant execute on all
-- functions to anon" ever applied a direct grant, FROM PUBLIC alone would not strip it.
REVOKE EXECUTE ON FUNCTION public.decide_report(UUID, TEXT) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.decide_report(UUID, TEXT) TO authenticated;
