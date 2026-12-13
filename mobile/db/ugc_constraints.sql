-- mobile/db/ugc_constraints.sql — server-side bounds on user-generated text + a
-- re-assert of the facts.category set the app actually uses. Idempotent.
--
-- The client screens enforce min/max length, but a direct PostgREST call bypasses the UI
-- and could insert whitespace-only or multi-MB payloads. These CHECKs are safety bounds
-- (deliberately looser than the UI limits) so they never reject a legitimate edit. The
-- handful of existing rows already satisfy them.

ALTER TABLE public.reviews DROP CONSTRAINT IF EXISTS reviews_content_len;
ALTER TABLE public.reviews
  ADD CONSTRAINT reviews_content_len
  CHECK (char_length(btrim(content)) BETWEEN 1 AND 5000);

ALTER TABLE public.reviews DROP CONSTRAINT IF EXISTS reviews_title_len;
ALTER TABLE public.reviews
  ADD CONSTRAINT reviews_title_len
  CHECK (title IS NULL OR char_length(title) <= 200);

ALTER TABLE public.facts DROP CONSTRAINT IF EXISTS facts_statement_len;
ALTER TABLE public.facts
  ADD CONSTRAINT facts_statement_len
  CHECK (char_length(btrim(statement)) BETWEEN 1 AND 2000);

-- Re-assert the category set to exactly what the Report-a-Fact UI offers
-- (safety/health/quality/legal/environmental/abuse/labor/other) plus the legacy
-- 'ownership' value already in older rows. Supersedes the base CHECK and
-- db/fix_fact_categories.sql; applying this guarantees abuse/labor are accepted, so a
-- user picking those categories no longer hits a failed insert.
ALTER TABLE public.facts DROP CONSTRAINT IF EXISTS facts_category_check;
ALTER TABLE public.facts
  ADD CONSTRAINT facts_category_check
  CHECK (category IN ('safety','ownership','health','quality','legal','environmental','abuse','labor','other'));
