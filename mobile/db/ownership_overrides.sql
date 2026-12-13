-- ownership_overrides.sql
-- §3d admin owner-edge curation. Admin-curated ownership edges (child_cid -> parent_cid)
-- that catalog_links.link_ownership_edges() UNIONs into attrs.owners on the NEXT offline
-- rebuild. DynamoDB serving stays the single authority; overrides survive rebuilds; auditable.
-- Admin-only end to end. Idempotent. Apply via mgmt API before the owner-edge curation UI goes live.

CREATE TABLE IF NOT EXISTS public.ownership_overrides (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  child_cid   UUID NOT NULL,
  parent_cid  UUID NOT NULL,
  edge_kind   TEXT NOT NULL DEFAULT 'parent_org'
              CHECK (edge_kind IN ('parent_org', 'owned_by')),
  proportion  NUMERIC CHECK (proportion IS NULL OR (proportion > 0 AND proportion <= 1)),
  valid_from  DATE,
  valid_to    DATE,
  rank        TEXT NOT NULL DEFAULT 'normal'
              CHECK (rank IN ('normal', 'preferred', 'deprecated')),
  active      BOOLEAN NOT NULL DEFAULT true,
  note        TEXT CHECK (note IS NULL OR char_length(note) <= 500),
  created_by  UUID REFERENCES public.users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  UUID REFERENCES public.users(id),
  CHECK (child_cid <> parent_cid),
  CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to)
);

-- Idempotent: add updated_by if missing (for environments that applied the table before this revision).
ALTER TABLE public.ownership_overrides ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES public.users(id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_ownership_overrides_edge
  ON public.ownership_overrides(child_cid, parent_cid);
CREATE INDEX IF NOT EXISTS idx_ownership_overrides_active
  ON public.ownership_overrides(active) WHERE active = true;

ALTER TABLE public.ownership_overrides ENABLE ROW LEVEL SECURITY;

-- Admin-only for every verb (private.is_admin returns false for anon -> anon matches no policy).
DROP POLICY IF EXISTS ownership_overrides_select_admin ON public.ownership_overrides;
CREATE POLICY ownership_overrides_select_admin ON public.ownership_overrides
  FOR SELECT TO authenticated USING (private.is_admin(auth.uid()));

DROP POLICY IF EXISTS ownership_overrides_write_admin ON public.ownership_overrides;
CREATE POLICY ownership_overrides_write_admin ON public.ownership_overrides
  FOR ALL TO authenticated
  USING (private.is_admin(auth.uid()))
  WITH CHECK (private.is_admin(auth.uid()));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ownership_overrides TO authenticated; -- gated to admins by RLS

-- Atomic admin upsert (add or correct one edge). Returns the row id.
CREATE OR REPLACE FUNCTION public.upsert_ownership_override(
  p_child      UUID,
  p_parent     UUID,
  p_edge_kind  TEXT DEFAULT 'parent_org',
  p_proportion NUMERIC DEFAULT NULL,
  p_valid_from DATE DEFAULT NULL,
  p_valid_to   DATE DEFAULT NULL,
  p_rank       TEXT DEFAULT 'normal',
  p_note       TEXT DEFAULT NULL
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
DECLARE v_id UUID;
BEGIN
  IF NOT private.is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_child = p_parent THEN
    RAISE EXCEPTION 'child and parent must differ' USING ERRCODE = '23514';
  END IF;
  IF p_edge_kind NOT IN ('parent_org', 'owned_by') THEN
    RAISE EXCEPTION 'invalid edge_kind: %', p_edge_kind USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.ownership_overrides
    (child_cid, parent_cid, edge_kind, proportion, valid_from, valid_to, rank, note, created_by, updated_by)
  VALUES (p_child, p_parent, p_edge_kind, p_proportion, p_valid_from, p_valid_to, p_rank, p_note, auth.uid(), auth.uid())
  ON CONFLICT (child_cid, parent_cid) DO UPDATE SET
    edge_kind = EXCLUDED.edge_kind, proportion = EXCLUDED.proportion,
    valid_from = EXCLUDED.valid_from, valid_to = EXCLUDED.valid_to,
    rank = EXCLUDED.rank, note = EXCLUDED.note, active = true,
    updated_by = auth.uid(), updated_at = now()
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

REVOKE EXECUTE ON FUNCTION public.upsert_ownership_override(UUID,UUID,TEXT,NUMERIC,DATE,DATE,TEXT,TEXT) FROM anon, PUBLIC;
GRANT  EXECUTE ON FUNCTION public.upsert_ownership_override(UUID,UUID,TEXT,NUMERIC,DATE,DATE,TEXT,TEXT) TO authenticated;

-- Soft-delete (active=false) so a removed edge is auditable and the rebuild skips it.
CREATE OR REPLACE FUNCTION public.deactivate_ownership_override(p_id UUID)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
BEGIN
  IF NOT private.is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.ownership_overrides SET active = false, updated_at = now(), updated_by = auth.uid() WHERE id = p_id;
END $$;

REVOKE EXECUTE ON FUNCTION public.deactivate_ownership_override(UUID) FROM anon, PUBLIC;
GRANT  EXECUTE ON FUNCTION public.deactivate_ownership_override(UUID) TO authenticated;
