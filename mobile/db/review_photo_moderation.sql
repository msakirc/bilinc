-- mobile/db/review_photo_moderation.sql — moderation-FIRST gate for user-uploaded
-- review photos (Apple 1.2 UGC / Turkish law / KVKK). Idempotent; apply AFTER
-- db/photo_sources.sql (which adds review_photos.status/source/attribution) and AFTER
-- db/policies.sql (review_photos_* policies) + db/more_fixes.sql (private.is_admin).
--
-- Why: photo_sources.sql adds review_photos.status with DEFAULT 'active' (fail-OPEN,
-- forward-compat only), and the base SELECT policy (review_photos_select_public) gates
-- only on the PARENT review being active — it never looks at the photo's own status. So
-- a freshly uploaded photo is publicly visible before any human/classifier sees it. This
-- migration flips the model to fail-CLOSED:
--   1. new photos default to 'pending'
--   2. the public may only SELECT photos whose OWN status = 'active' (parent still active)
--   3. authors/admins may still see their own pending/rejected photos
--   4. a BEFORE-UPDATE trigger stops authors self-approving (status is admin-only)
--   5. admins approve/reject via the public.decide_review_photo() RPC (is_admin-guarded),
--      mirroring decide_claim / decide_report.
--
-- Rekognition (or any auto-classifier) is intentionally NOT wired here: launch with
-- manual approval in /yonetim; add a classifier later as an ASYNC, fail-to-manual-queue
-- step that only ever sets status, never blocks the upload.
--
-- Existing rows keep whatever status they already have (DEFAULT only affects new INSERTs),
-- so legitimate pre-existing photos are grandfathered 'active'. No backfill needed.

-- ---------------------------------------------------------------------------
-- 1. Fail-closed default for new uploads
-- ---------------------------------------------------------------------------
ALTER TABLE public.review_photos ALTER COLUMN status SET DEFAULT 'pending';

-- ---------------------------------------------------------------------------
-- 2. SELECT gate: public sees only active photos of active reviews;
--    author sees own (any status); admin sees all.
--    SPLIT BY ROLE (critical): the privileged branch calls private.is_admin, and
--    the `anon` role has NO EXECUTE on private.is_admin / USAGE on schema private.
--    Postgres does not guarantee it short-circuits the OR before evaluating the
--    function, so a single TO-public policy that references is_admin makes EVERY
--    anonymous SELECT of review_photos throw 42501 "permission denied for function
--    is_admin" — i.e. guests can't see ANY review photo. So anon gets a function-free
--    public-active policy, and the own-review/admin branch is scoped TO authenticated
--    (which does hold EXECUTE on is_admin). Mirrors listing_photos_select_active.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "review_photos_select_public" ON public.review_photos;
DROP POLICY IF EXISTS "review_photos_select_active" ON public.review_photos;
DROP POLICY IF EXISTS "review_photos_select_authed" ON public.review_photos;

CREATE POLICY "review_photos_select_active" ON public.review_photos
  FOR SELECT TO public
  USING (
    status = 'active'
    AND EXISTS (
      SELECT 1 FROM public.reviews r
      WHERE r.id = review_photos.review_id
        AND r.status = 'active'
    )
  );

CREATE POLICY "review_photos_select_authed" ON public.review_photos
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.reviews r
      WHERE r.id = review_photos.review_id
        AND r.user_id = auth.uid()
    )
    OR private.is_admin(auth.uid())
  );

-- ---------------------------------------------------------------------------
-- 3. Block authors from self-approving (status is admin-only).
--    The base review_photos_update_author policy lets authors UPDATE their own
--    photos (caption/sort_order) — without this trigger they could also flip
--    status='active'. We block any status change made by a logged-in non-admin.
--    auth.uid() IS NULL (service-role / SECURITY DEFINER context) is allowed so
--    the admin RPC below and back-office tooling are not locked out.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.review_photos_block_status_selfwrite()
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
    RAISE EXCEPTION 'review_photos.status may only be changed by an admin';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_review_photos_block_status ON public.review_photos;
CREATE TRIGGER trg_review_photos_block_status
  BEFORE UPDATE ON public.review_photos
  FOR EACH ROW
  EXECUTE FUNCTION private.review_photos_block_status_selfwrite();

-- ---------------------------------------------------------------------------
-- 4. Admin approve/reject RPC (powers the /yonetim photo queue).
--    SECURITY DEFINER + in-function is_admin guard, exactly like public.decide_claim.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.decide_review_photo(p_photo UUID, p_status TEXT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
BEGIN
  IF NOT private.is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  IF p_status NOT IN ('active','rejected') THEN
    RAISE EXCEPTION 'invalid status: %', p_status;
  END IF;
  UPDATE public.review_photos SET status = p_status WHERE id = p_photo;
END;
$$;

-- Revoke anon BY NAME too, not only via PUBLIC: Supabase's blanket "grant execute
-- on all functions to anon" leaves a DIRECT anon grant that FROM public won't strip
-- (the is_admin guard still blocks anon, but least privilege = no EXECUTE at all).
REVOKE ALL ON FUNCTION public.decide_review_photo(UUID, TEXT) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.decide_review_photo(UUID, TEXT) TO authenticated;
