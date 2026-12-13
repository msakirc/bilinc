-- SECURITY (low-sev, same class) — extend the users self-escalation guard to is_active.
-- prevent_privilege_self_escalation currently guards user_type / reputation_score /
-- credibility_level. is_active is ALSO in the `authenticated` UPDATE column grant, so a
-- non-admin could PATCH /rest/v1/users?id=eq.<own> {"is_active":true} to re-enable an
-- account an admin disabled (ban evasion) — or {"is_active":false} to self-deactivate.
--
-- The only legitimate writer of is_active is the admin panel toggle
-- (web/.../yonetim/kullanicilar → users.update({is_active})), which runs with an admin
-- JWT: current_user='authenticated' AND user_type='admin' → exempt by the same check that
-- already lets admins change the other privileged columns. delete_account() is SECURITY
-- DEFINER (runs as owner, current_user<>'authenticated') → exempt. So adding is_active to
-- the guard closes the hole without breaking any real path.
--
-- CREATE OR REPLACE supersedes the copy in prelaunch_admin_hardening.sql (same function,
-- same trigger). SECURITY INVOKER so current_user reflects the caller. Idempotent.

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
     OR NEW.credibility_level IS DISTINCT FROM OLD.credibility_level
     OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN

    IF current_user = 'authenticated' THEN
      SELECT user_type INTO caller_type FROM public.users WHERE id = auth.uid();
      IF COALESCE(caller_type, '') <> 'admin' THEN
        RAISE EXCEPTION
          'not authorized to modify privileged user fields (user_type / reputation_score / credibility_level / is_active)';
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
