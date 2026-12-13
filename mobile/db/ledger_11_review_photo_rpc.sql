-- mobile/db/ledger_11_review_photo_rpc.sql
-- Evidence-ledger M1. Rep-tiered review-photo submission. Trusted authors (reputation >= 100) get
-- their photo live immediately (status='active'); rookies fail closed to 'pending'. review_photos has
-- NO uploaded_by/user_id column — authorship is via review_id -> reviews.user_id (verified in
-- tables.sql). SECURITY DEFINER is required because end-users hold no grant to set review_photos.status
-- and the status-block trigger forbids non-admin status flips; the DEFINER RPC is the only trusted
-- write path. The URL CHECK + count-cap triggers already on review_photos still fire (DEFINER does not
-- bypass table triggers/CHECKs). Idempotent.
CREATE OR REPLACE FUNCTION public.submit_review_photo(
  p_review_id uuid, p_url text, p_attribution text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_uid uuid := auth.uid(); v_status text; v_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'auth required' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.reviews r WHERE r.id = p_review_id AND r.user_id = v_uid) THEN
    RAISE EXCEPTION 'not review author' USING ERRCODE = '42501';
  END IF;
  v_status := CASE WHEN public.get_user_reputation(v_uid) >= 100 THEN 'active' ELSE 'pending' END;
  INSERT INTO public.review_photos (review_id, url, attribution, status)
  VALUES (p_review_id, p_url, p_attribution, v_status)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.submit_review_photo(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_review_photo(uuid, text, text) TO authenticated;
