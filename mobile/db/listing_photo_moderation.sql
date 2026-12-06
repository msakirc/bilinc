-- mobile/db/listing_photo_moderation.sql — SOURCE-AWARE fail-closed moderation gate
-- for listing_photos (Layer-B user/owner storefront uploads). Idempotent. Apply AFTER
-- db/photo_sources.sql (widens listing_photos.source + adds attribution),
-- db/policies.sql + db/more_fixes.sql (listing_photos_* policies, private.is_admin,
-- private.user_owns_listing / user_can_manage_listing), and AFTER db/content_moderation.sql
-- + db/decide_report.sql (this file redefines public.decide_report to add a photo branch).
--
-- This is the listing_photos mirror of mobile/db/review_photo_moderation.sql, with ONE
-- structural difference: it is SOURCE-AWARE. review_photos are always UGC, so that mirror
-- flips the column DEFAULT to 'pending' globally. listing_photos are MIXED: trusted machine
-- sources (Panoramax discovery, OFF/Commons/Wikidata/Mapillary/Google/api scrapers — Handoff A)
-- write 'active' rows directly and MUST stay visible; only UNTRUSTED uploads (plain 'user',
-- and 'owner' uploads that aren't from a verified owner) must fail closed to 'pending'. So we
-- do NOT touch the column default (it stays 'active' for the direct scraper writes) and instead
-- gate at INSERT time on WHO is writing.
--
--   1. source-aware BEFORE-INSERT gate: force status='pending' for untrusted end-user writes;
--      leave trusted machine writes + verified-owner uploads at their chosen (active) status.
--   2. SELECT gate: public sees a photo only if its OWN status='active' AND parent listing
--      active; author sees own (any status); managers/admins see all.
--   3. BEFORE-UPDATE trigger: a logged-in non-admin can never change status (admin-only).
--   4. public.decide_listing_photo() RPC (is_admin-guarded) — the /yonetim approve/reject path.
--   5. Handoff-A fallback provenance columns (provider_image_id / captured_lat / captured_lon).
--   6. Per-photo TAKEDOWN: widen content_reports.content_type to allow 'listing_photo' and
--      teach public.decide_report('hide') to reject the photo (the load-bearing legal path).
--
-- Auto-classifiers (Rekognition/etc.) are intentionally NOT wired here: launch with manual
-- /yonetim approval; add a classifier later as an ASYNC, fail-to-manual-queue step that only
-- ever sets status, never blocks the upload. Existing rows keep their current status (no backfill).

-- ---------------------------------------------------------------------------
-- 1. Source-aware fail-closed INSERT gate.
--    Discriminator is auth.uid(), NOT the client-supplied `source` column — because the base
--    listing_photos_insert_auth policy pins uploaded_by=auth.uid() but does NOT restrict
--    `source`, so a normal authenticated user could otherwise INSERT source='panoramax'/'api'
--    + status='active' via direct PostgREST and skip moderation entirely. Keying on auth.uid()
--    closes that forged-source hole and is the same anti-forge idiom used across this schema.
--      * auth.uid() IS NULL  → service-role scraper / SECURITY DEFINER (Handoff A panoramax,
--                              OFF/Commons/Wikidata/Mapillary/Google/api) → leave status as-is.
--      * admin              → leave status as-is (may pre-approve).
--      * verified owner of the listing → trusted Layer-B owner upload → leave status as-is.
--      * everyone else (plain 'user' uploads, forged trusted sources) → force 'pending'.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.listing_photos_source_gate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
BEGIN
  -- Trusted machine context (scrapers run as service_role / DEFINER; auth.uid() IS NULL).
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  -- Admins may pre-approve.
  IF private.is_admin(auth.uid()) THEN
    RETURN NEW;
  END IF;
  -- Verified owner uploading to a listing they own → trusted Layer-B path.
  IF private.user_owns_listing(auth.uid(), NEW.listing_id) THEN
    RETURN NEW;
  END IF;
  -- Untrusted UGC (incl. any attempt to forge a trusted `source`): fail closed.
  NEW.status := 'pending';
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_listing_photos_source_gate ON public.listing_photos;
CREATE TRIGGER trg_listing_photos_source_gate
  BEFORE INSERT ON public.listing_photos
  FOR EACH ROW
  EXECUTE FUNCTION private.listing_photos_source_gate();

-- ---------------------------------------------------------------------------
-- 2. SELECT gate. Permissive policies OR together:
--    - select_active : own status='active' AND parent listing active (public gate, TO public)
--    - select_author : uploader (any status) OR admin (any status) — TO authenticated
--    - select_manager: listing manager sees all (already defined in more_fixes.sql; kept)
--    The base select_active only checked status='active' (no parent-active join); we tighten
--    it to mirror review_photos_select_active so a photo of a removed/merged listing is hidden.
--    select_author is scoped TO authenticated (critical): it calls private.is_admin, and the
--    `anon` role lacks EXECUTE on it — a TO-public policy referencing is_admin makes every
--    anonymous SELECT of listing_photos throw 42501 "permission denied for function is_admin"
--    (guests then see NO storefront photos). anon is served entirely by the function-free
--    select_active; the is_admin/own branch only matters for logged-in users anyway.
--    (select_manager stays TO public — anon holds EXECUTE on user_can_manage_listing, and it
--    returns false for a NULL uid, so it never trips.)
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "listing_photos_select_active" ON public.listing_photos;
CREATE POLICY "listing_photos_select_active" ON public.listing_photos
  FOR SELECT TO public
  USING (
    status = 'active'
    AND EXISTS (
      SELECT 1 FROM public.listings l
      WHERE l.id = listing_photos.listing_id
        AND l.status = 'active'
    )
  );

DROP POLICY IF EXISTS "listing_photos_select_author" ON public.listing_photos;
CREATE POLICY "listing_photos_select_author" ON public.listing_photos
  FOR SELECT TO authenticated
  USING (
    uploaded_by = auth.uid()
    OR private.is_admin(auth.uid())
  );

-- ---------------------------------------------------------------------------
-- 3. Block non-admins from changing status (self-approve). The base
--    listing_photos_update_manager policy lets managers UPDATE their listing's photos
--    (caption/is_primary/sort_order) — without this trigger they could also flip
--    status='active'. Moderation is admin-only now; managers keep every other edit.
--    auth.uid() IS NULL (service-role / DEFINER, incl. the RPC below) is exempt.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.listing_photos_block_status_selfwrite()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status
     AND auth.uid() IS NOT NULL
     AND NOT private.is_admin(auth.uid())
  THEN
    RAISE EXCEPTION 'listing_photos.status may only be changed by an admin';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_listing_photos_block_status ON public.listing_photos;
CREATE TRIGGER trg_listing_photos_block_status
  BEFORE UPDATE ON public.listing_photos
  FOR EACH ROW
  EXECUTE FUNCTION private.listing_photos_block_status_selfwrite();

-- ---------------------------------------------------------------------------
-- 4. Admin approve/reject RPC (powers the /yonetim listing-photo queue).
--    SECURITY DEFINER + in-function is_admin guard, exactly like public.decide_review_photo.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.decide_listing_photo(p_photo UUID, p_status TEXT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
BEGIN
  IF NOT private.is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_status NOT IN ('active','rejected') THEN
    RAISE EXCEPTION 'invalid status: %', p_status USING ERRCODE = '22023';
  END IF;
  UPDATE public.listing_photos SET status = p_status WHERE id = p_photo;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.decide_listing_photo(UUID, TEXT) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.decide_listing_photo(UUID, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Handoff-A fallback provenance columns (coordinate names with Handoff A).
-- ---------------------------------------------------------------------------
ALTER TABLE public.listing_photos ADD COLUMN IF NOT EXISTS provider_image_id text;
ALTER TABLE public.listing_photos ADD COLUMN IF NOT EXISTS captured_lat double precision;
ALTER TABLE public.listing_photos ADD COLUMN IF NOT EXISTS captured_lon double precision;

-- ---------------------------------------------------------------------------
-- 6. Per-photo TAKEDOWN path (audit correction B2). The content_reports table only
--    allowed content_type IN ('review','fact'), so a per-photo takedown INSERT was rejected
--    and public.decide_report had no branch to act on it — yet takedown is the load-bearing
--    legal mitigation for storefront imagery. Widen the CHECK and teach decide_report to
--    reject the photo on 'hide'. The unique key + index are already (content_type,content_id),
--    so no schema change there. This CREATE OR REPLACE supersedes the copy in decide_report.sql.
-- ---------------------------------------------------------------------------
ALTER TABLE public.content_reports DROP CONSTRAINT IF EXISTS content_reports_content_type_check;
ALTER TABLE public.content_reports
  ADD CONSTRAINT content_reports_content_type_check
  CHECK (content_type IN ('review', 'fact', 'listing_photo'));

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
