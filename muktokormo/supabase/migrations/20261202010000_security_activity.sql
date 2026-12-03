CREATE TABLE public.security_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('login_succeeded', 'login_failed', 'login_restricted', 'new_device',
    'password_changed', 'password_recovered', 'email_changed', 'phone_changed', 'mfa_enabled',
    'mfa_disabled', 'sessions_revoked', 'nid_document_accessed')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX security_events_user_time_idx ON public.security_events (user_id, created_at DESC);
CREATE INDEX security_events_time_idx ON public.security_events (created_at);
ALTER TABLE public.security_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.security_events FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.security_events TO authenticated;
CREATE POLICY security_events_read ON public.security_events FOR SELECT TO authenticated
  USING ((SELECT public.account_access() ->> 'status') = 'active'
    AND (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin(auth.uid()))));

CREATE FUNCTION public.record_security_event(p_kind text, p_user_id uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  event_id uuid;
  account_role text;
  notice text;
BEGIN
  INSERT INTO public.security_events (kind, user_id) VALUES (p_kind, p_user_id) RETURNING id INTO event_id;
  notice := CASE p_kind
    WHEN 'new_device' THEN 'A browser you have not used recently signed in to your account.'
    WHEN 'password_changed' THEN 'Your account password was changed.'
    WHEN 'password_recovered' THEN 'Your account password was reset through email recovery.'
    WHEN 'email_changed' THEN 'Your account email address was changed.'
    WHEN 'phone_changed' THEN 'Your verified phone number was updated.'
    WHEN 'mfa_enabled' THEN 'An authenticator was added to your account.'
    WHEN 'mfa_disabled' THEN 'An authenticator was removed from your account.'
    WHEN 'sessions_revoked' THEN 'One or more sessions were signed out.'
    ELSE NULL END;
  IF p_user_id IS NULL OR notice IS NULL THEN RETURN; END IF;

  account_role := CASE
    WHEN EXISTS (SELECT 1 FROM public.admins WHERE user_id = p_user_id) THEN 'admin'
    WHEN EXISTS (SELECT 1 FROM public.clients WHERE user_id = p_user_id) THEN 'client'
    WHEN EXISTS (SELECT 1 FROM public.freelancers WHERE user_id = p_user_id) THEN 'freelancer'
    ELSE NULL END;
  IF account_role IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, role_target, event_key, title, message)
    VALUES (p_user_id, account_role, 'security:' || event_id, 'Account security', notice);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.record_security_event(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_security_event(text, uuid) TO service_role;

-- The application mirror follows the email after Supabase confirms the change.
DROP POLICY IF EXISTS users_insert_own ON public.users;
REVOKE INSERT, UPDATE ON public.users FROM PUBLIC, anon, authenticated;
GRANT UPDATE (name) ON public.users TO authenticated;

CREATE FUNCTION public.sync_confirmed_account_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.users SET email = NEW.email WHERE id = NEW.id;
  PERFORM public.record_security_event('email_changed', NEW.id);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_confirmed_account_email() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER on_auth_confirmed_email_change AFTER UPDATE OF email ON auth.users
  FOR EACH ROW WHEN (OLD.email IS DISTINCT FROM NEW.email AND NEW.email IS NOT NULL AND NEW.email_confirmed_at IS NOT NULL)
  EXECUTE FUNCTION public.sync_confirmed_account_email();

CREATE TABLE public.security_devices (
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  device_hash text NOT NULL CHECK (device_hash ~ '^[0-9a-f]{64}$'),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, device_hash)
);
CREATE INDEX security_devices_seen_idx ON public.security_devices (last_seen_at);
ALTER TABLE public.security_devices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.security_devices FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.record_account_login(p_user_id uuid, p_device_hash text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.record_security_event('login_succeeded', p_user_id);
  INSERT INTO public.security_devices (user_id, device_hash) VALUES (p_user_id, p_device_hash)
  ON CONFLICT DO NOTHING;
  IF FOUND THEN
    PERFORM public.record_security_event('new_device', p_user_id);
  ELSE
    UPDATE public.security_devices SET last_seen_at = now() WHERE user_id = p_user_id AND device_hash = p_device_hash;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.record_account_login(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_account_login(uuid, text) TO service_role;

CREATE TABLE public.security_rate_windows (
  key text PRIMARY KEY CHECK (char_length(key) <= 100),
  started_at timestamptz NOT NULL,
  last_attempt_at timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0)
);
CREATE INDEX security_rate_windows_time_idx ON public.security_rate_windows (started_at);
ALTER TABLE public.security_rate_windows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.security_rate_windows FROM PUBLIC, anon, authenticated, service_role;

-- One conditional upsert serializes contenders for a key across all app instances.
CREATE FUNCTION public.consume_security_limit(p_key text, p_window integer, p_limit integer, p_progressive boolean)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  attempt_time timestamptz := clock_timestamp();
  window_duration interval := make_interval(secs => p_window);
  window_state public.security_rate_windows;
BEGIN
  INSERT INTO public.security_rate_windows AS counters (key, started_at, last_attempt_at, attempts)
  VALUES (p_key, attempt_time, attempt_time, 1)
  ON CONFLICT (key) DO UPDATE SET
    started_at = CASE WHEN counters.started_at + window_duration <= attempt_time
      THEN attempt_time ELSE counters.started_at END,
    last_attempt_at = attempt_time,
    attempts = CASE WHEN counters.started_at + window_duration <= attempt_time
      THEN 1 ELSE counters.attempts + 1 END
  WHERE counters.started_at + window_duration <= attempt_time
    OR (counters.attempts < p_limit AND (NOT p_progressive OR counters.attempts < 5
      OR counters.last_attempt_at + make_interval(secs => power(2, least(counters.attempts - 4, 6))) <= attempt_time))
  RETURNING * INTO window_state;

  IF FOUND THEN RETURN 0; END IF;
  SELECT * INTO STRICT window_state FROM public.security_rate_windows WHERE key = p_key;
  IF window_state.attempts >= p_limit THEN
    RETURN greatest(1, ceil(extract(epoch FROM window_state.started_at + window_duration - attempt_time))::integer);
  END IF;
  RETURN greatest(1, ceil(extract(epoch FROM window_state.last_attempt_at
    + make_interval(secs => power(2, least(window_state.attempts - 4, 6))) - attempt_time))::integer);
END;
$$;
REVOKE ALL ON FUNCTION public.consume_security_limit(text, integer, integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_security_limit(text, integer, integer, boolean) TO service_role;

CREATE FUNCTION public.list_account_sessions()
RETURNS TABLE (id uuid, user_agent text, created_at timestamptz, refreshed_at timestamptz, is_current boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.id, left(s.user_agent, 320), s.created_at, s.refreshed_at AT TIME ZONE 'UTC',
    s.id = (auth.jwt() ->> 'session_id')::uuid
  FROM auth.sessions AS s
  WHERE s.user_id = auth.uid() AND (s.not_after IS NULL OR s.not_after > now())
    AND (SELECT public.account_access() ->> 'status') = 'active'
  ORDER BY s.created_at DESC
  LIMIT 100;
$$;
REVOKE ALL ON FUNCTION public.list_account_sessions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_account_sessions() TO authenticated;

-- Supabase Auth's logout implementation deletes the session row. Its refresh
-- token foreign key cascades, and JWTs lose app access through account_access().
CREATE FUNCTION public.revoke_account_session(p_session_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF (public.account_access() ->> 'status') IS DISTINCT FROM 'active' THEN RETURN false; END IF;
  DELETE FROM auth.sessions
  WHERE id = p_session_id AND user_id = auth.uid()
    AND id <> (auth.jwt() ->> 'session_id')::uuid;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM public.record_security_event('sessions_revoked', auth.uid());
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.revoke_account_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_account_session(uuid) TO authenticated;

-- Schedule as a privileged operator after approving the retention period.
CREATE FUNCTION public.prune_security_activity()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  DELETE FROM public.security_events WHERE created_at < now() - interval '90 days';
  DELETE FROM public.security_devices WHERE last_seen_at < now() - interval '90 days';
  DELETE FROM public.security_rate_windows WHERE started_at < now() - interval '1 day';
$$;
REVOKE ALL ON FUNCTION public.prune_security_activity() FROM PUBLIC, anon, authenticated, service_role;
