-- mobile/db/ledger_01_columns.sql
-- Evidence-ledger M1 (additive). Adds Records/Reviews columns. Idempotent. No drops (M3).
ALTER TABLE public.facts
  ADD COLUMN IF NOT EXISTS record_state text NOT NULL DEFAULT 'active'
    CHECK (record_state IN ('active','disputed','removed','archived')),
  ADD COLUMN IF NOT EXISTS consequence_category text
    CHECK (consequence_category IN ('safety','health','hygiene','fraud','legal','environmental','quality','labor','general')),
  ADD COLUMN IF NOT EXISTS evidence_tier text
    CHECK (evidence_tier IN ('adjudicated_official','official_record')),
  ADD COLUMN IF NOT EXISTS match_confidence text
    CHECK (match_confidence IN ('high','weak'));

ALTER TABLE public.reviews
  ADD COLUMN IF NOT EXISTS review_aspect text NOT NULL DEFAULT 'general'
    CHECK (review_aspect IN ('cleanliness','staff','billing','safety','service','product','general')),
  ADD COLUMN IF NOT EXISTS aspect_sentiment text
    CHECK (aspect_sentiment IN ('positive','negative'));
