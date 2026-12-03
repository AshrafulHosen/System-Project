-- Run after the migrations on a local Supabase database. All fixtures roll back.
BEGIN;

CREATE FUNCTION pg_temp.check_security(condition boolean, description text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF condition IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'FAIL: %', description; END IF;
  RAISE NOTICE 'PASS: %', description;
END;
$$;

DO $$
DECLARE
  client_id uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  client_session uuid := gen_random_uuid();
  second_session uuid := gen_random_uuid();
  admin_session uuid := gen_random_uuid();
  factor uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id, email, aud, role, email_confirmed_at, raw_user_meta_data) VALUES
    (client_id, client_id || '@security.test', 'authenticated', 'authenticated', now(), '{"role":"client"}'),
    (admin_id, admin_id || '@security.test', 'authenticated', 'authenticated', now(), '{"role":"admin"}');
  INSERT INTO public.admins (user_id) VALUES (admin_id);
  INSERT INTO auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at)
    VALUES (factor, admin_id, 'totp', 'verified', now(), now());
  INSERT INTO auth.sessions (id, user_id, factor_id, aal, created_at, updated_at) VALUES
    (client_session, client_id, NULL, 'aal1', now(), now()),
    (second_session, client_id, NULL, 'aal1', now(), now()),
    (admin_session, admin_id, factor, 'aal2', now(), now());
  PERFORM set_config('test.client', client_id::text, true);
  PERFORM set_config('test.admin', admin_id::text, true);
  PERFORM set_config('test.client_session', client_session::text, true);
  PERFORM set_config('test.second_session', second_session::text, true);
  PERFORM set_config('test.admin_session', admin_session::text, true);
  PERFORM set_config('test.factor', factor::text, true);
  PERFORM pg_temp.check_security(EXISTS (SELECT 1 FROM public.clients WHERE user_id = client_id), 'signup creates one marketplace profile');
  PERFORM pg_temp.check_security(NOT EXISTS (SELECT 1 FROM public.freelancers WHERE user_id = client_id), 'signup does not create the other role');
  UPDATE auth.users SET raw_user_meta_data = '{"role":"freelancer"}' WHERE id = client_id;
END;
$$;

SELECT set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', current_setting('test.client'),
  'session_id', current_setting('test.client_session'), 'aal', 'aal1')::text, true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.check_security(public.account_access() ->> 'role' = 'client', 'metadata edit cannot change role');
SELECT pg_temp.check_security(public.account_access() ->> 'status' = 'active', 'an active client without MFA can access the app');
SELECT pg_temp.check_security(NOT public.is_admin(current_setting('test.admin')::uuid), 'caller cannot inspect another account for admin status');
SELECT pg_temp.check_security(NOT has_table_privilege(current_user, 'public.freelancers', 'INSERT'), 'browser cannot create another role profile');
SELECT pg_temp.check_security(NOT has_function_privilege(current_user, 'public.consume_security_limit(text,integer,integer,boolean)', 'EXECUTE'), 'browser cannot invoke the service limiter');
SELECT pg_temp.check_security((SELECT count(*) = 2 FROM public.list_account_sessions()), 'session list is scoped to its owner');
SELECT pg_temp.check_security(NOT public.revoke_account_session(current_setting('test.admin_session')::uuid), 'caller cannot revoke another account session');
SELECT pg_temp.check_security(public.revoke_account_session(current_setting('test.second_session')::uuid), 'owner can revoke another device');
SELECT pg_temp.check_security(EXISTS (SELECT 1 FROM public.security_events WHERE kind = 'sessions_revoked'), 'revocation is visible in account audit history');
RESET ROLE;

SELECT set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', current_setting('test.client'),
  'session_id', current_setting('test.second_session'), 'aal', 'aal1')::text, true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.check_security(public.account_access() ->> 'status' = 'inactive', 'outstanding claims are denied after revocation');
SELECT pg_temp.check_security(NOT EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid()), 'revoked session cannot read private profile data');
RESET ROLE;

SELECT set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', current_setting('test.admin'),
  'session_id', current_setting('test.admin_session'), 'aal', 'aal1')::text, true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.check_security(public.account_access() ->> 'status' = 'mfa_required', 'password-only admin token must complete MFA');
SELECT pg_temp.check_security(NOT public.is_admin(auth.uid()), 'admin privileges are unavailable at AAL1');
SELECT pg_temp.check_security(NOT EXISTS (SELECT 1 FROM public.admins), 'AAL1 admin cannot read the administrator roster');
RESET ROLE;

SELECT set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', current_setting('test.admin'),
  'session_id', current_setting('test.admin_session'), 'aal', 'aal2')::text, true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.check_security(public.is_admin(auth.uid()), 'verified TOTP grants admin privileges');
SELECT pg_temp.check_security(EXISTS (SELECT 1 FROM public.admins WHERE user_id = auth.uid()), 'verified admin can read the roster');
RESET ROLE;
UPDATE auth.mfa_factors SET status = 'unverified' WHERE id = current_setting('test.factor')::uuid;
SET LOCAL ROLE authenticated;
SELECT pg_temp.check_security(public.account_access() ->> 'status' = 'mfa_enrollment_required', 'admin must enroll again after losing the last verified factor');
SELECT pg_temp.check_security(NOT public.is_admin(auth.uid()), 'stale AAL2 cannot grant admin privileges');
RESET ROLE;

DO $$
DECLARE rate_key text := 'test:' || gen_random_uuid();
BEGIN
  FOR i IN 1..5 LOOP
    PERFORM pg_temp.check_security(public.consume_security_limit(rate_key, 60, 20, true) = 0, 'initial login attempt allowed');
  END LOOP;
  PERFORM pg_temp.check_security(public.consume_security_limit(rate_key, 60, 20, true) > 0, 'repeated attempts get progressive throttling');
  UPDATE public.security_rate_windows SET started_at = now() - interval '2 minutes' WHERE key = rate_key;
  PERFORM pg_temp.check_security(public.consume_security_limit(rate_key, 60, 20, true) = 0, 'throttle expires without a permanent lockout');
END;
$$;

SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);

DO $$
DECLARE
  account_id uuid := current_setting('test.client')::uuid;
  phone text := '+88019' || lpad(floor(random() * 100000000)::text, 8, '0');
  test_hash text := repeat('a', 64);
BEGIN
  PERFORM pg_temp.check_security((public.phone_otp_begin_send(account_id, phone, NULL, test_hash, 300, 60, 3, 3, 8, 900) ->> 'ok')::boolean,
    'Nishchit OTP reservation can create a pending verification');
  PERFORM pg_temp.check_security(public.phone_otp_begin_send(account_id, phone, NULL, test_hash, 300, 60, 3, 3, 8, 900) ->> 'code' = 'COOLDOWN',
    'OTP resend cooldown is enforced in the database');
  UPDATE public.phone_verifications SET expires_at = now() - interval '1 second' WHERE user_id = account_id;
  PERFORM pg_temp.check_security(public.phone_otp_take_attempt(account_id, 5) ->> 'code' = 'EXPIRED', 'expired OTP attempts are rejected');
  PERFORM pg_temp.check_security(public.phone_otp_complete(account_id, test_hash) ->> 'code' = 'NO_PENDING', 'expired OTP cannot mark a phone verified');
  UPDATE public.phone_verifications SET expires_at = now() + interval '5 minutes' WHERE user_id = account_id;
  PERFORM pg_temp.check_security((public.phone_otp_complete(account_id, test_hash) ->> 'ok')::boolean, 'matching OTP is consumed');
  PERFORM pg_temp.check_security(public.phone_otp_complete(account_id, test_hash) ->> 'code' = 'NO_PENDING', 'consumed OTP cannot be replayed');
END;
$$;

ROLLBACK;
