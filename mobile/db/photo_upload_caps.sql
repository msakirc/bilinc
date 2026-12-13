-- mobile/db/photo_upload_caps.sql — server-side per-parent count caps on UGC photo
-- uploads, so a direct-PostgREST script can't flood the moderation queue (a
-- moderation DoS) or run up Storage/R2 cost with thousands of pending rows. The
-- insert RLS (review_photos author / listing_photos_insert_auth) bounds WHO writes
-- and the moderation gate bounds status, but NEITHER bounds HOW MANY. These BEFORE-
-- INSERT triggers add that bound. Idempotent. Apply AFTER review_photo_moderation.sql
-- + listing_photo_moderation.sql (reuses private.is_admin / private.user_owns_listing).
--
-- Caps are generous (well above any legit UI, which caps at ~5): they're an abuse
-- ceiling, not a product limit. Trusted machine writes are exempt so bulk catalog
-- imagery (Panoramax discovery, scrapers) and verified-owner galleries are unbounded.

-- ---------------------------------------------------------------------------
-- review_photos: at most 10 photos per review (all review photos are user UGC).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.review_photos_cap()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.review_photos WHERE review_id = NEW.review_id;
  IF n >= 10 THEN
    RAISE EXCEPTION 'review photo limit reached (max 10 per review)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_review_photos_cap ON public.review_photos;
CREATE TRIGGER trg_review_photos_cap
  BEFORE INSERT ON public.review_photos
  FOR EACH ROW
  EXECUTE FUNCTION private.review_photos_cap();

-- ---------------------------------------------------------------------------
-- listing_photos: at most 12 photos per (listing, uploader) for UNTRUSTED end-user
-- uploads. Service/scraper (auth.uid() NULL), admins, and verified owners are exempt
-- (bulk catalog images + owner galleries). Same auth.uid() discriminator as the
-- source-aware moderation gate, so the exemption set matches exactly.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.listing_photos_cap()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE n int;
BEGIN
  IF auth.uid() IS NULL
     OR private.is_admin(auth.uid())
     OR private.user_owns_listing(auth.uid(), NEW.listing_id)
  THEN
    RETURN NEW;
  END IF;
  SELECT count(*) INTO n FROM public.listing_photos
    WHERE listing_id = NEW.listing_id AND uploaded_by = auth.uid();
  IF n >= 12 THEN
    RAISE EXCEPTION 'listing photo limit reached (max 12 per listing per user)'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_listing_photos_cap ON public.listing_photos;
CREATE TRIGGER trg_listing_photos_cap
  BEFORE INSERT ON public.listing_photos
  FOR EACH ROW
  EXECUTE FUNCTION private.listing_photos_cap();
