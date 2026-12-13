-- fact_stats_visible_only.sql
-- Reconcile get_listing_stats.total_facts with the public display filter.
--
-- Context: the ministry-facts dedup/hygiene pass (2026-08-19) added a public
-- read filter so weak `needs_review` (and `pending`) facts no longer surface on
-- public listing pages or feed JSON-LD/ClaimReview (verified + disputed only).
-- But total_facts still counted `verification_status != 'retracted'` — i.e. it
-- INCLUDED needs_review/pending. That count drives the web SEO indexability gate
-- (hasContent = total_facts > 0), so a listing whose only facts are needs_review
-- would be robots:index yet render zero facts (thin/empty indexable page).
--
-- Fix: total_facts counts only the publicly-visible statuses (verified, disputed),
-- matching PUBLIC_FACT_STATUSES on the app side. verified_facts / disputed_facts
-- are unchanged. Idempotent CREATE OR REPLACE.

CREATE OR REPLACE FUNCTION public.get_listing_stats(p_listing_id UUID)
RETURNS TABLE (
  total_reviews BIGINT,
  average_rating NUMERIC,
  rating_1 BIGINT,
  rating_2 BIGINT,
  rating_3 BIGINT,
  rating_4 BIGINT,
  rating_5 BIGINT,
  total_facts BIGINT,
  verified_facts BIGINT,
  disputed_facts BIGINT,
  total_photos BIGINT
)
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
  RETURN QUERY
  SELECT
    (SELECT COUNT(*) FROM reviews WHERE listing_id = p_listing_id AND status = 'active'),
    (SELECT ROUND(AVG(rating)::numeric, 2) FROM reviews WHERE listing_id = p_listing_id AND status = 'active'),
    (SELECT COUNT(*) FROM reviews WHERE listing_id = p_listing_id AND status = 'active' AND rating = 1),
    (SELECT COUNT(*) FROM reviews WHERE listing_id = p_listing_id AND status = 'active' AND rating = 2),
    (SELECT COUNT(*) FROM reviews WHERE listing_id = p_listing_id AND status = 'active' AND rating = 3),
    (SELECT COUNT(*) FROM reviews WHERE listing_id = p_listing_id AND status = 'active' AND rating = 4),
    (SELECT COUNT(*) FROM reviews WHERE listing_id = p_listing_id AND status = 'active' AND rating = 5),
    -- publicly-visible facts only (was: != 'retracted', which leaked needs_review/pending into the count)
    (SELECT COUNT(*) FROM facts WHERE listing_id = p_listing_id AND verification_status IN ('verified', 'disputed')),
    (SELECT COUNT(*) FROM facts WHERE listing_id = p_listing_id AND verification_status = 'verified'),
    (SELECT COUNT(*) FROM facts WHERE listing_id = p_listing_id AND verification_status = 'disputed'),
    (SELECT COUNT(*) FROM listing_photos WHERE listing_id = p_listing_id AND status = 'active');
END;
$$;
