-- mobile/db/review_photos_url_check.sql — SECURITY: url/attribution CHECK bounds on
-- review_photos, mirroring db/listing_photos_url_check.sql for the review side.
-- Idempotent. Apply after photo_sources.sql (adds review_photos.attribution).
--
-- Why: review_photos_insert_author (policies.sql) pins the writer to the review's
-- author but does NOT constrain `url`, so an authed user could POST (raw PostgREST) a
-- review_photos row with url=http://169.254.169.254/latest/meta-data/ (SSRF) or a
-- 1x1 tracking pixel. review_photos.url is rendered as <img src> in the admin queue
-- (/yonetim/yorum-fotolari) and on public review cards, so a privileged-session /
-- guest browser auto-fetches it → internal-metadata probe + IP/UA leak. Not JS-exec
-- (img src, not href), but same class as listing_photos_url_valid / facts_evidence_url_valid.
-- NOT host-pinned: legit rows are Supabase Storage / R2 URLs across several hosts.

ALTER TABLE public.review_photos DROP CONSTRAINT IF EXISTS review_photos_url_valid;
ALTER TABLE public.review_photos
  ADD CONSTRAINT review_photos_url_valid
  CHECK (url ~ '^https?://' AND length(url) <= 2048);

ALTER TABLE public.review_photos DROP CONSTRAINT IF EXISTS review_photos_attribution_len;
ALTER TABLE public.review_photos
  ADD CONSTRAINT review_photos_attribution_len
  CHECK (attribution IS NULL OR length(attribution) <= 1024);
