-- mobile/db/listing_photos_url_check.sql — SECURITY: bound listing_photos.url to
-- an http(s) URL of sane length. Idempotent. Apply AFTER tables.sql (+ any of the
-- photo migrations); order-independent otherwise.
--
-- Why: listing_photos_insert_auth (policies.sql) pins uploaded_by=auth.uid() but
-- does NOT validate `url`, so an authenticated user can POST a pending row via
-- direct PostgREST with an arbitrary `url` (external origin, javascript:, data:).
-- The value is rendered as an <img src> in the /yonetim/fotolar moderation queue
-- and the /panel owner grid — so an admin/owner simply VIEWING the queue makes
-- their browser auto-fetch the attacker-controlled URL (IP + User-Agent leak,
-- tracking pixel, internal-URL probing from a privileged session). It won't
-- execute JS (img src, not href), but the auto-fetch on the moderation surface is
-- the exact reason facts.evidence_url already carries facts_evidence_url_valid.
-- This mirrors that guard for listing_photos.
--
-- Scope note: intentionally NOT host-pinned. listing_photos legitimately holds
-- many hosts — Supabase/R2 for user/owner uploads, plus Panoramax/Commons/OFF
-- hotlinks for catalog images (photo_sources.sql). http(s)+length is the right
-- bound; pinning hosts would break catalog hotlinks. Legit uploads write a
-- Supabase getPublicUrl (https) so no existing legit row violates this.

ALTER TABLE public.listing_photos
  DROP CONSTRAINT IF EXISTS listing_photos_url_valid;

ALTER TABLE public.listing_photos
  ADD CONSTRAINT listing_photos_url_valid
  CHECK (url ~ '^https?://' AND length(url) <= 2048);

-- Also bound `attribution` (rendered verbatim on the public hero as the mandatory
-- CC-BY-SA credit). Only trusted paths (scrapers/admin) write it and users write
-- NULL, so the DoS surface is small — but a multi-MB credit string would still
-- bloat the hero payload. NULL stays valid (user/owner photos have no credit).
ALTER TABLE public.listing_photos
  DROP CONSTRAINT IF EXISTS listing_photos_attribution_len;

ALTER TABLE public.listing_photos
  ADD CONSTRAINT listing_photos_attribution_len
  CHECK (attribution IS NULL OR length(attribution) <= 1024);
