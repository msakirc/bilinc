-- mobile/db/listing_photo_rehost.sql — HANDOFF-C TASK 5 (approve -> R2). Two
-- idempotent changes:
--
-- 1. public.decide_listing_photo gains an OPTIONAL p_new_url. On admin approve the
--    server route (/api/admin/listing-photos/approve) copies the moderated Supabase
--    upload's bytes to Cloudflare R2 ($0 egress) and repoints the served url at the
--    R2 public domain — the status flip + url rewrite happen ATOMICALLY under the
--    same is_admin guard. SECURITY DEFINER bypasses the manager-only UPDATE RLS
--    (listing_photos_update_manager is the ONLY update policy → a plain admin UPDATE
--    of another owner's row would be denied); the listing_photos_url_valid CHECK
--    still enforces https + <=2048 on the new url, so a bad url raises. Reject path
--    is unchanged (p_new_url omitted -> NULL -> status-only update). Supersedes the
--    2-arg definition in listing_photo_moderation.sql.
--
-- 2. Admin storage DELETE policy on the listing-photos bucket. The bucket's
--    owner-scoped delete (owner = auth.uid(), listing_photos_bucket.sql) let a user
--    delete only their OWN object — so an ADMIN rejecting a USER's photo, and the
--    approve route deleting the Supabase original after the R2 copy, could NOT purge
--    the bytes (RLS denied) → they lingered in a PUBLIC bucket (cost + KVKK). Add an
--    admin-scoped DELETE so moderation actually reclaims the bytes. This is what
--    makes decideReviewPhoto/decideListingPhoto's reject-purge and the R2 sweep
--    effective for a non-owner admin.
--
-- Run AFTER listing_photo_moderation.sql + listing_photos_bucket.sql. Idempotent.

-- 1. Extend the decision RPC. DROP the 2-arg form first so PostgREST resolves to a
--    single overload (a 2-arg rpc call still matches the 3-arg via the p_new_url
--    default, so the reject path keeps working unchanged).
DROP FUNCTION IF EXISTS public.decide_listing_photo(UUID, TEXT);

CREATE OR REPLACE FUNCTION public.decide_listing_photo(
  p_photo UUID,
  p_status TEXT,
  p_new_url TEXT DEFAULT NULL
)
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
  IF p_new_url IS NOT NULL AND p_status = 'active' THEN
    -- Atomic status + url repoint (R2). The url CHECK constraint guards the value.
    UPDATE public.listing_photos SET status = p_status, url = p_new_url WHERE id = p_photo;
  ELSE
    UPDATE public.listing_photos SET status = p_status WHERE id = p_photo;
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.decide_listing_photo(UUID, TEXT, TEXT) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.decide_listing_photo(UUID, TEXT, TEXT) TO authenticated;

-- 2. Admins may purge listing-photos objects (moderation reject + approve->R2 sweep).
--    TO authenticated so anon never evaluates private.is_admin (avoids the 42501
--    anon-execute landmine); coexists with the owner-scoped delete policy.
DROP POLICY IF EXISTS "listing_photos_bucket_admin_delete" ON storage.objects;
CREATE POLICY "listing_photos_bucket_admin_delete"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'listing-photos' AND private.is_admin(auth.uid()));
