-- The registration request may choose a marketplace role once. Subsequent
-- metadata edits cannot create a profile or change database authorization.
REVOKE CREATE ON SCHEMA public FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.provision_marketplace_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  profile jsonb := NEW.raw_user_meta_data;
  rate_text text := profile ->> 'hourly_rate';
  rate numeric := 1200;
BEGIN
  IF profile ->> 'role' = 'client' THEN
    INSERT INTO public.clients (user_id, company_name)
    VALUES (NEW.id, left(profile ->> 'company_name', 255));
  ELSIF profile ->> 'role' = 'freelancer' THEN
    IF rate_text ~ '^[0-9]{1,9}(\.[0-9]{1,2})?$' THEN
      rate := rate_text::numeric;
    END IF;
    INSERT INTO public.freelancers (user_id, title, hourly_rate, skills, bio)
    VALUES (NEW.id, left(profile ->> 'title', 255), rate,
      ARRAY(SELECT left(value #>> '{}', 100)
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(profile -> 'skills') = 'array'
          THEN profile -> 'skills' ELSE '[]'::jsonb END)
        WHERE jsonb_typeof(value) = 'string' LIMIT 50),
      left(profile ->> 'bio', 12000));
  END IF;
  RETURN NEW;
END;
$$;

-- Auth triggers for the same event run in name order. The existing trigger
-- creates public.users before the marketplace foreign key is populated.
CREATE TRIGGER on_auth_user_created_marketplace_profile
  AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.provision_marketplace_profile();

DROP POLICY IF EXISTS clients_insert_own ON public.clients;
DROP POLICY IF EXISTS freelancers_insert_own ON public.freelancers;
DROP POLICY IF EXISTS clients_delete_own ON public.clients;
DROP POLICY IF EXISTS freelancers_delete_own ON public.freelancers;
REVOKE INSERT, DELETE ON public.clients, public.freelancers FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.provision_marketplace_profile(), public.handle_new_user(),
  public.set_profile_display_name(), public.sync_user_name_to_profiles(),
  public.sync_project_proposals_count() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.account_access()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH account AS (
    SELECT auth.uid() AS uid, auth.jwt() AS claims
  ), session AS (
    SELECT s.id, s.aal, s.factor_id
    FROM account JOIN auth.sessions AS s ON s.id = (account.claims ->> 'session_id')::uuid AND s.user_id = account.uid
    WHERE s.not_after IS NULL OR s.not_after > now()
  ), facts AS (
    SELECT
      EXISTS (SELECT 1 FROM session) AS live,
      EXISTS (SELECT 1 FROM auth.users WHERE id = account.uid AND email_confirmed_at IS NOT NULL) AS email_verified,
      EXISTS (SELECT 1 FROM public.admins WHERE user_id = account.uid) AS admin,
      EXISTS (SELECT 1 FROM public.clients WHERE user_id = account.uid) AS client,
      EXISTS (SELECT 1 FROM public.freelancers WHERE user_id = account.uid) AS freelancer,
      EXISTS (SELECT 1 FROM auth.mfa_factors WHERE user_id = account.uid
        AND status = 'verified' AND factor_type = 'totp') AS totp,
      EXISTS (SELECT 1 FROM auth.mfa_factors WHERE user_id = account.uid AND status = 'verified') AS mfa,
      COALESCE(account.claims ->> 'aal' = 'aal2', false) AND EXISTS (
        SELECT 1 FROM session JOIN auth.mfa_factors AS factor ON factor.id = session.factor_id
        WHERE session.aal = 'aal2' AND factor.status = 'verified' AND factor.user_id = account.uid
      ) AS aal2,
      EXISTS (SELECT 1 FROM session JOIN auth.mfa_factors AS factor ON factor.id = session.factor_id
        WHERE factor.factor_type = 'totp' AND factor.user_id = account.uid) AS session_totp
    FROM account
  )
  SELECT jsonb_build_object(
    'role', CASE WHEN admin THEN 'admin' WHEN client AND NOT freelancer THEN 'client'
      WHEN freelancer AND NOT client THEN 'freelancer' END,
    'status', CASE WHEN NOT live THEN 'inactive'
      WHEN NOT email_verified THEN 'email_unverified'
      WHEN admin AND NOT totp THEN 'mfa_enrollment_required'
      WHEN (admin AND NOT session_totp) OR ((admin OR mfa) AND NOT aal2) THEN 'mfa_required'
      WHEN NOT admin AND client AND freelancer THEN 'role_conflict'
      ELSE 'active' END
  ) FROM facts;
$$;

REVOKE ALL ON FUNCTION public.account_access() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.account_access() TO authenticated;

-- Keep the existing administrator lookup for trusted service RPC callers.
-- Direct PostgREST callers must be checking their own live AAL2 session.
CREATE OR REPLACE FUNCTION public.is_admin(uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN current_setting('role', true) = 'service_role'
      OR (current_setting('role', true) = 'none' AND session_user IN ('postgres', 'supabase_admin'))
      THEN EXISTS (SELECT 1 FROM public.admins WHERE user_id = uid)
    WHEN uid = auth.uid() THEN (
      SELECT access ->> 'role' = 'admin' AND access ->> 'status' = 'active'
      FROM (SELECT public.account_access() AS access) AS account
    )
    ELSE false
  END;
$$;

REVOKE ALL ON FUNCTION public.is_admin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_contract_party(p_contract_id uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE WHEN p_uid IS NULL OR NOT COALESCE(
    current_setting('role', true) = 'service_role'
    OR (current_setting('role', true) = 'none' AND session_user IN ('postgres', 'supabase_admin'))
    OR (p_uid = auth.uid() AND public.account_access() ->> 'status' = 'active'), false)
  THEN false ELSE EXISTS (
    SELECT 1 FROM public.contracts AS ct
    LEFT JOIN public.proposals AS p ON p.id = ct.proposal_id
    LEFT JOIN public.projects AS pr ON pr.id = p.project_id
    LEFT JOIN public.clients AS c ON c.id = COALESCE(ct.client_id, pr.client_id)
    LEFT JOIN public.freelancers AS f ON f.id = COALESCE(ct.freelancer_id, p.freelancer_id)
    WHERE ct.id = p_contract_id AND (c.user_id = p_uid OR f.user_id = p_uid)
  ) END;
$$;

CREATE OR REPLACE FUNCTION public.project_file_access(p_project_id uuid, p_uid uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_uid IS NULL OR NOT COALESCE(current_setting('role', true) = 'service_role'
      OR (current_setting('role', true) = 'none' AND session_user IN ('postgres', 'supabase_admin'))
      OR (p_uid = auth.uid() AND public.account_access() ->> 'status' = 'active'), false) THEN NULL
    WHEN EXISTS (
      SELECT 1 FROM public.projects AS pr JOIN public.clients AS c ON c.id = pr.client_id
      WHERE pr.id = p_project_id AND c.user_id = p_uid
    ) THEN 'owner'
    WHEN EXISTS (
      SELECT 1 FROM public.contracts AS ct
      LEFT JOIN public.proposals AS p ON p.id = ct.proposal_id
      JOIN public.freelancers AS f ON f.id = COALESCE(ct.freelancer_id, p.freelancer_id)
      WHERE COALESCE(ct.project_id, p.project_id) = p_project_id AND f.user_id = p_uid
    ) THEN 'hired'
    WHEN public.is_admin(p_uid) THEN 'admin'
    ELSE NULL
  END;
$$;

-- A restrictive policy composes with all existing permissive ownership policies.
-- Public browsing via the anon role and trusted service processing are preserved.
DO $$
DECLARE
  target text;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'users', 'admins', 'clients', 'freelancers', 'projects', 'proposals', 'contracts', 'reviews',
    'proposal_milestones', 'saved_talent', 'payments', 'payment_transactions', 'escrow_ledger',
    'refund_requests', 'notifications', 'contract_milestones', 'milestone_submissions',
    'milestone_disputes', 'milestone_events', 'review_reports', 'review_moderation_events',
    'ai_generations', 'nid_verifications', 'nid_verification_events', 'project_files',
    'review_fraud_analyses', 'review_fraud_verifications'
  ] LOOP
    EXECUTE format('CREATE POLICY live_account_session ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.account_access() ->> ''status'') = ''active'') WITH CHECK ((SELECT public.account_access() ->> ''status'') = ''active'')', target);
  END LOOP;
END;
$$;
