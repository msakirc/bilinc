-- mobile/db/ledger_10_reports.sql
-- Evidence-ledger M1. Extend the takedown path to Records. (a) widen content_reports.content_type to
-- add 'record'; (b) widen the reason CHECK to add the legal grounds the ledger uses; (c) CREATE OR
-- REPLACE public.decide_report — reproduced VERBATIM from listing_photo_moderation.sql (the current
-- definition, preserving review/fact/listing_photo branches) + an explicit 'record' branch that sets
-- record_state='removed' (set directly, NOT via the dual-write trigger). Idempotent. Supersedes the
-- decide_report copy in listing_photo_moderation.sql.

-- (a) content_type: add 'record'
ALTER TABLE public.content_reports DROP CONSTRAINT IF EXISTS content_reports_content_type_check;
ALTER TABLE public.content_reports
  ADD CONSTRAINT content_reports_content_type_check
  CHECK (content_type IN ('review','fact','listing_photo','record'));

-- (b) reason: widen to include ledger legal grounds (existing rows use the 5 legacy values, all kept)
ALTER TABLE public.content_reports DROP CONSTRAINT IF EXISTS content_reports_reason_check;
ALTER TABLE public.content_reports
  ADD CONSTRAINT content_reports_reason_check
  CHECK (reason IN ('spam','offensive','false_info','harassment','other',
                    'illegal','kvkk_personal_data','court_order','rtbf',
                    'forged_evidence','defamation_adjudicated','person_present'));

-- (c) decide_report with the added 'record' branch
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
    ELSIF v_type = 'fact' THEN
      UPDATE public.facts SET verification_status = 'retracted', is_flagged = false WHERE id = v_content;
    ELSIF v_type = 'record' THEN
      UPDATE public.facts SET record_state = 'removed', is_flagged = false WHERE id = v_content;
    ELSIF v_type = 'listing_photo' THEN
      UPDATE public.listing_photos SET status = 'rejected' WHERE id = v_content;
    END IF;
    -- Resolve every open report against this content, not just the one clicked.
    UPDATE public.content_reports SET status = 'actioned'
      WHERE content_type = v_type AND content_id = v_content AND status = 'pending';
  ELSE
    UPDATE public.content_reports SET status = 'dismissed' WHERE id = p_report;
  END IF;
END $$;

REVOKE EXECUTE ON FUNCTION public.decide_report(UUID, TEXT) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.decide_report(UUID, TEXT) TO authenticated;
