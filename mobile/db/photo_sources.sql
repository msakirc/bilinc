-- mobile/db/photo_sources.sql — widen the photo source vocabulary for the catalog
-- image scrapers, add a licence-credit column, and add forward-compat moderation +
-- provenance columns to review_photos. Idempotent; apply before going live.
--
-- Why: the catalog image scrapers hotlink images from new providers — fixed OFF
-- product images (source 'off'), Wikidata/Commons brand logos & place images
-- (P154/P18, source 'commons'/'wikidata'), and later Mapillary storefronts. The
-- base listing_photos CHECK only allowed (user, owner, google, api), so any scraper
-- write would be rejected, and there was nowhere to store the credit that Commons /
-- OFF / Mapillary licences all require.
--
-- The moderation pipeline that CONSUMES review_photos.status lives on the other fork;
-- this migration only ADDS the columns so writes are forward-compatible.

-- ---------------------------------------------------------------------------
-- listing_photos: widen `source` + add `attribution`
-- ---------------------------------------------------------------------------
ALTER TABLE public.listing_photos DROP CONSTRAINT IF EXISTS listing_photos_source_check;
ALTER TABLE public.listing_photos
  ADD CONSTRAINT listing_photos_source_check
  CHECK (source IN ('user','owner','google','api','off','commons','wikidata','mapillary','kartaview','panoramax'));

ALTER TABLE public.listing_photos ADD COLUMN IF NOT EXISTS attribution text;

-- ---------------------------------------------------------------------------
-- review_photos: add status / source / attribution (forward-compat)
-- ---------------------------------------------------------------------------
ALTER TABLE public.review_photos ADD COLUMN IF NOT EXISTS status text DEFAULT 'active';
ALTER TABLE public.review_photos ADD COLUMN IF NOT EXISTS source text DEFAULT 'user';
ALTER TABLE public.review_photos ADD COLUMN IF NOT EXISTS attribution text;

ALTER TABLE public.review_photos DROP CONSTRAINT IF EXISTS review_photos_status_check;
ALTER TABLE public.review_photos
  ADD CONSTRAINT review_photos_status_check
  CHECK (status IN ('active','pending','rejected'));

ALTER TABLE public.review_photos DROP CONSTRAINT IF EXISTS review_photos_source_check;
ALTER TABLE public.review_photos
  ADD CONSTRAINT review_photos_source_check
  CHECK (source IN ('user','owner','google','api','off','commons','wikidata','mapillary','kartaview','panoramax'));
