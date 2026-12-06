-- mobile/db/listing_photos_bucket.sql — dedicated PUBLIC storage bucket for
-- Layer-B storefront (listing) photo uploads (user + owner), with a HARD
-- server-side byte cap + MIME allowlist. Idempotent. Apply via mgmt API / SQL
-- Editor (buckets ARE creatable from SQL — see storage_verification_bucket.sql).
--
-- Why a dedicated bucket (not reuse `review-photos`): storefront photos have a
-- distinct lifecycle — a pending upload lives here only transiently until an admin
-- approves it and the approve→R2 step (Handoff C task 5) copies the bytes to R2 and
-- (optionally) deletes the Supabase original. Keeping them out of `review-photos`
-- lets that sweep target one bucket and keeps the tighter MIME/size policy isolated.
--
-- SECURITY (audit correction B3): RLS never inspects request bytes, so THIS bucket
-- config is the ONLY enforceable upload control — the byte cap + MIME allowlist are
-- the real gate against multi-MB / non-image uploads via the direct Storage API.
--   * file_size_limit  = 6 MB (client resizes to <=1600px webp; 6 MB is slack headroom)
--   * allowed_mime_types = image/webp, image/jpeg (client emits webp; jpeg tolerated)
--
-- NOTE on visibility: the bucket is PUBLIC-read (hero images are public, and D's
-- getListingPhotos serves the Supabase url until R2). Object bytes are therefore
-- fetchable by anyone who knows the URL — same threat model as `review-photos`. The
-- moderation gate is on the listing_photos ROW (listing_photo_moderation.sql SELECT
-- gate hides pending rows), so a pending photo's URL is never surfaced. Accepted +
-- consistent with the existing review-photo design.

-- 1. Create the bucket (id == name), PUBLIC, hardened. ON CONFLICT re-asserts the
--    cap/allowlist even if the bucket pre-existed unhardened.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'listing-photos',
  'listing-photos',
  true,
  6291456,                                   -- 6 MB
  ARRAY['image/webp', 'image/jpeg']
)
ON CONFLICT (id) DO UPDATE
  SET public = true,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 2. Storage RLS on storage.objects scoped to this bucket. Folder convention:
--    listing-photos/listings/<listing_id>/<ts>-<i>.webp
--    Mirrors the bilinc-media policy set (public read + authenticated write +
--    owner-scoped update/delete).

-- Public read (bucket is public; policy kept explicit + harmless, and future-proofs
-- a switch to private).
DROP POLICY IF EXISTS "listing_photos_bucket_public_read" ON storage.objects;
CREATE POLICY "listing_photos_bucket_public_read"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'listing-photos');

-- Any authenticated user may upload (the listing_photos ROW insert + the
-- source-aware moderation trigger decide whether it is publicly visible).
DROP POLICY IF EXISTS "listing_photos_bucket_authenticated_insert" ON storage.objects;
CREATE POLICY "listing_photos_bucket_authenticated_insert"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'listing-photos');

-- A user may update/delete only objects they own (their own contributions, and
-- the KVKK erasure sweep runs as service_role / DEFINER so it is unaffected).
DROP POLICY IF EXISTS "listing_photos_bucket_owner_update" ON storage.objects;
CREATE POLICY "listing_photos_bucket_owner_update"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (bucket_id = 'listing-photos' AND owner = auth.uid());

DROP POLICY IF EXISTS "listing_photos_bucket_owner_delete" ON storage.objects;
CREATE POLICY "listing_photos_bucket_owner_delete"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'listing-photos' AND owner = auth.uid());
