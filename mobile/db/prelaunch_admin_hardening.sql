-- =====================================================
-- PRE-LAUNCH ADMIN HARDENING  (idempotent, safe to re-run)
-- =====================================================
-- Bundles two security fixes the admin panel depends on. Applying THIS one
-- file guarantees both are live, so neither can be lost again to an
-- undocumented run order.
--
--   (A) listing_edits field_name allowlist — apply_approved_edit() blindly did
--       UPDATE listings SET <field_name> = new_value for ANY column. %I blocks
--       SQL injection but NOT arbitrary-column writes, so an approved edit (or
--       an owner/trusted auto-approved one) could overwrite average_rating,
--       status, total_reviews, is_verified, created_by, etc. The admin UI's
--       KNOWN_FIELDS list was client-side only. Enforce it in the DB.
--
--   (B) re-assert prevent_privilege_self_escalation — the users-table column
--       guard from fix_users_rls_selfescalation.sql was never wired into the
--       canonical run order (CLAUDE.md), so a fresh deploy could ship without
--       it and expose full privilege escalation (PATCH users.user_type=admin).
--       Re-created here so it travels with the rest of the hardening.
--
-- Run order: apply AFTER db/tables.sql + db/fixes.sql (which define the
-- listing_edits triggers and the users table). See CLAUDE.md.

-- -----------------------------------------------------
-- (A) listing_edits field_name allowlist
-- -----------------------------------------------------
-- Single source of truth for the allowlist. Mirrors KNOWN_FIELDS in
-- web/src/app/(admin)/yonetim/duzenlemeler/page.tsx. To allow a new editable
-- column, add it in BOTH places.
CREATE OR REPLACE FUNCTION private.listing_edit_field_allowed(p_field TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT p_field = ANY (ARRAY[
    'name',
    'description',
    'address_line',
    'city_code',
    'entity_type',
    'category_id',
    'phone',
    'website'
  ]);
$$;

-- Reject poison rows at the door: an edit naming a non-allowlisted column never
-- gets created, so it can neither sit in the admin queue nor be auto-approved.
CREATE OR REPLACE FUNCTION private.validate_listing_edit_field()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT private.listing_edit_field_allowed(NEW.field_name) THEN
    RAISE EXCEPTION 'field_name % is not editable', NEW.field_name
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS listing_edits_validate_field ON public.listing_edits;
CREATE TRIGGER listing_edits_validate_field
BEFORE INSERT OR UPDATE OF field_name ON public.listing_edits
FOR EACH ROW EXECUTE FUNCTION private.validate_listing_edit_field();

-- Defense-in-depth: even if a poison row already exists, never write a
-- non-allowlisted column to listings on approval.
CREATE OR REPLACE FUNCTION apply_approved_edit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF NEW.status IN ('approved', 'auto_approved') AND OLD.status = 'pending' THEN
    IF NOT private.listing_edit_field_allowed(NEW.field_name) THEN
      RAISE EXCEPTION 'field_name % is not editable', NEW.field_name
        USING ERRCODE = 'check_violation';
    END IF;
    EXECUTE format(
      'UPDATE listings SET %I = $1, updated_at = NOW() WHERE id = $2',
      NEW.field_name
    ) USING NEW.new_value, NEW.listing_id;
  END IF;
  RETURN NEW;
END;
$$;

-- -----------------------------------------------------
-- (B) prevent privilege self-escalation via users table
-- -----------------------------------------------------
-- Verbatim from fix_users_rls_selfescalation.sql. MUST stay SECURITY INVOKER so
-- current_user reflects the calling role ('authenticated' for direct end-user
-- PostgREST writes; the owner role for SECURITY DEFINER reputation triggers;
-- 'service_role' for admin tooling). See that file's header for the full
-- rationale.
CREATE OR REPLACE FUNCTION public.prevent_privilege_self_escalation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  caller_type text;
BEGIN
  IF NEW.user_type IS DISTINCT FROM OLD.user_type
     OR NEW.reputation_score IS DISTINCT FROM OLD.reputation_score
     OR NEW.credibility_level IS DISTINCT FROM OLD.credibility_level THEN

    IF current_user = 'authenticated' THEN
      SELECT user_type INTO caller_type FROM public.users WHERE id = auth.uid();
      IF COALESCE(caller_type, '') <> 'admin' THEN
        RAISE EXCEPTION
          'not authorized to modify privileged user fields (user_type / reputation_score / credibility_level)';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_privilege_self_escalation ON public.users;
CREATE TRIGGER trg_prevent_privilege_self_escalation
  BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.prevent_privilege_self_escalation();
