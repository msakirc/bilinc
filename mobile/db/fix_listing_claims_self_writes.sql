-- SECURITY FIX — privilege self-escalation via listing_claims.
-- Fourth in the series — see fix_users_rls_selfescalation.sql,
-- fix_facts_reviews_rls_selfescalation.sql, and fix_privileged_self_writes.sql.
-- Same class: an ownership-gated UPDATE policy (listing_claims_update_own_pending,
-- USING/CHECK auth.uid()=user_id AND status='pending') + `authenticated` column
-- UPDATE grants let the claim owner self-write decision/authority columns on their
-- OWN PENDING claim with the anon key.
--
-- The WITH CHECK pins status='pending', so the owner cannot self-grant 'verified'
-- (the gate every ownership flow reads — private.user_owns_listing requires
-- status='verified'). decide_claim() OVERWRITES status/verified_at/verified_by/
-- expires_at on approval, so forging those on a pending claim is neutralised too.
--
-- THE HOLE decide_claim() does NOT close: `role`. The branch-ownership path in
-- private.user_owns_listing grants management of a parent company's child branches
-- when a verified claim has role='owner'. An attacker can:
--     PATCH /rest/v1/listing_claims?id=eq.<own pending>  {"role":"owner"}
-- then have an admin approve the (real) verification video for that one listing —
-- decide_claim never touches role, so role='owner' persists and the user now
-- manages EVERY child branch, not just the approved listing. rejection_reason
-- survives approval via COALESCE, and verification_notes / is_legacy_method /
-- verified_* could mislead admin triage or let a legacy claim dodge re-verify.
--
-- Mechanism (same class as the prior three fixes): a BEFORE UPDATE SECURITY INVOKER
-- trigger guards the decision/authority columns and polices only current_user =
-- 'authenticated' (a direct end-user PostgREST write). SECURITY DEFINER system
-- functions (decide_claim, sweep_stale_claims) run as their owner, service_role is
-- its own role, and an admin acting via JWT passes the user_type='admin' check —
-- all exempt. The owner's legitimate pending-claim submission fields
-- (verification_method, verification_document_url, captured_lat/lng/at,
-- liveness_nonce, tax_number, consent_at) stay writable. Idempotent.
--
-- The guarded set is compared via to_jsonb(NEW/OLD) keyed lookups rather than
-- NEW.col refs ON PURPOSE: this table is mid-migration (decided_at /
-- is_legacy_method only exist once verification_video_method.sql + decide_claim.sql
-- are applied — not yet on prod as of 2026-06-28). A NEW.decided_at ref would raise
-- 42703 "record new has no field" on every UPDATE where the column is absent. A
-- jsonb ->> key on a missing column yields NULL on both sides → no spurious block,
-- and the column is auto-guarded the moment those migrations add it. No re-apply
-- of THIS file needed when the schema catches up.

create or replace function public.prevent_claim_authority_self_write()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  caller_type text;
  guarded text[] := array[
    'role','status','verified_by','verified_at','expires_at',
    'decided_at','rejection_reason','verification_notes','is_legacy_method'
  ];
  oj jsonb := to_jsonb(old);
  nj jsonb := to_jsonb(new);
  col text;
  changed boolean := false;
begin
  foreach col in array guarded loop
    if (nj ->> col) is distinct from (oj ->> col) then
      changed := true;
      exit;
    end if;
  end loop;

  if changed and current_user = 'authenticated' then
    select user_type into caller_type from public.users where id = auth.uid();
    if coalesce(caller_type, '') <> 'admin' then
      raise exception
        'not authorized to modify claim authority fields (role / status / verification decision)';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_prevent_claim_authority_self_write on public.listing_claims;
create trigger trg_prevent_claim_authority_self_write
  before update on public.listing_claims
  for each row execute function public.prevent_claim_authority_self_write();
