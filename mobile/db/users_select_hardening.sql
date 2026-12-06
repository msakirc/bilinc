-- mobile/db/users_select_hardening.sql — limit anonymous reads of public.users to a
-- minimal, display-safe column set. Idempotent.
--
-- The users_select_public RLS policy (USING is_active = true) is row-level only, so a
-- logged-out client could SELECT every column of every active user (user_type,
-- last_active, created_at, is_active, reputation, …) — username enumeration + bulk
-- profile harvesting, a KVKK data-minimization problem. RLS cannot restrict columns;
-- column privileges can.
--
-- Anonymous paths only ever need: username (availability check + author label),
-- reputation_score + credibility_level (embedded on reviews/facts), and id/display_name/
-- avatar_url for profile display. Everything the app reads anonymously is in the set
-- below. Authenticated keeps full SELECT (needed to read its OWN user_type/is_active via
-- select('*'); rows are still capped by the existing RLS policies).
--
-- NOTE: RLS USING expressions can still reference is_active even though anon cannot
-- SELECT that column — policy evaluation is not constrained by the caller's column grants.

REVOKE SELECT ON public.users FROM PUBLIC;
REVOKE SELECT ON public.users FROM anon;

-- Authenticated + service_role retain full table SELECT (rows gated by RLS).
GRANT SELECT ON public.users TO authenticated;
GRANT SELECT ON public.users TO service_role;

-- Anonymous: display-safe columns only.
GRANT SELECT (id, username, display_name, avatar_url, reputation_score, credibility_level)
  ON public.users TO anon;
