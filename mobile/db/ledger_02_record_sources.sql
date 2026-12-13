-- mobile/db/ledger_02_record_sources.sql
-- Evidence-ledger M1. First-class provenance for Records (official adjudicated sources only in
-- Setting B). Machine-written ONLY: NO authenticated INSERT/UPDATE/DELETE policy, so source_type is
-- structurally unforgeable (end-users never touch this table). Keeps `source` (scraper id) and
-- `source_type` (tier) SEPARATE + UNIQUE(source, external_key) verbatim so the ministry injector's
-- dedup contract survives. Idempotent. No drops. Supersedes fact_sources conceptually (the injector
-- switches its write target here only in M3; fact_sources stays until then).
CREATE TABLE IF NOT EXISTS public.record_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_id uuid NOT NULL REFERENCES public.facts(id) ON DELETE CASCADE,
  source text NOT NULL,                    -- scraper id (tarim/titck/reklam/rekabet/...)
  source_type text NOT NULL CHECK (source_type IN ('adjudicated_official','official_record')),
  authority_or_outlet text,
  url text CHECK (url IS NULL OR (url ~ '^https?://' AND length(url) <= 2048)),
  external_key text,
  captured_at timestamptz DEFAULT now(),
  raw_json jsonb,
  masking_reviewed_by uuid REFERENCES public.users(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_record_sources_source_extkey
  ON public.record_sources(source, external_key);
CREATE INDEX IF NOT EXISTS idx_record_sources_record ON public.record_sources(record_id);

ALTER TABLE public.record_sources ENABLE ROW LEVEL SECURITY;

-- Public may read sources of publicly-visible records only (function-free predicate → anon-safe).
DROP POLICY IF EXISTS record_sources_select_public ON public.record_sources;
CREATE POLICY record_sources_select_public ON public.record_sources
  FOR SELECT TO public
  USING (EXISTS (SELECT 1 FROM public.facts f
                 WHERE f.id = record_id AND f.record_state IN ('active','disputed')));

-- NO INSERT/UPDATE/DELETE policy for authenticated → only service_role (RLS-exempt) + admin tooling
-- write. This is the anti-forge posture: end-users cannot create Records or set source_type.
GRANT SELECT ON public.record_sources TO anon, authenticated;
