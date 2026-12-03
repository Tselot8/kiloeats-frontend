-- Only SHA-256 digests of random 256-bit session IDs are stored. CSRF tokens
-- are independent synchronizer tokens, never usable as session credentials.
CREATE TABLE public.sessions (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  csrf_token text NOT NULL CHECK (csrf_token ~ '^[A-Za-z0-9_-]{43}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  idle_expires_at timestamptz NOT NULL,
  absolute_expires_at timestamptz NOT NULL,
  CHECK (created_at <= last_seen_at AND last_seen_at <= idle_expires_at),
  CHECK (idle_expires_at <= absolute_expires_at AND created_at < absolute_expires_at)
);
CREATE INDEX sessions_by_user ON public.sessions(user_id);
CREATE INDEX sessions_idle_expiry ON public.sessions(idle_expires_at);
CREATE INDEX sessions_absolute_expiry ON public.sessions(absolute_expires_at);

-- A disabled-then-reactivated account must not revive dormant sessions.
-- Future password changes also invalidate all prior sessions.
CREATE FUNCTION public.revoke_changed_account_sessions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.account_status = 'disabled' AND OLD.account_status IS DISTINCT FROM NEW.account_status)
     OR OLD.password_hash IS DISTINCT FROM NEW.password_hash THEN
    DELETE FROM public.sessions WHERE user_id = NEW.id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER revoke_changed_account_sessions AFTER UPDATE OF account_status, password_hash ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.revoke_changed_account_sessions();
