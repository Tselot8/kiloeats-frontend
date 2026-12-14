ALTER TABLE public.student_profiles ADD COLUMN verification_version integer NOT NULL DEFAULT 1 CHECK (verification_version > 0);
CREATE FUNCTION public.bump_student_verification_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.verification_version = OLD.verification_version + 1; RETURN NEW; END $$;
CREATE TRIGGER bump_student_verification_version BEFORE UPDATE OF verification_status,campus_id ON public.student_profiles
  FOR EACH ROW EXECUTE FUNCTION public.bump_student_verification_version();

CREATE TABLE public.student_verification_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES public.student_profiles(user_id),
  campus_id text NOT NULL REFERENCES public.campuses(id),
  attempt_number integer NOT NULL CHECK (attempt_number > 0),
  previous_attempt_id uuid,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','rejected')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (student_id,attempt_number), UNIQUE (id,student_id),
  FOREIGN KEY (previous_attempt_id,student_id) REFERENCES public.student_verification_attempts(id,student_id),
  CHECK (previous_attempt_id IS NULL OR previous_attempt_id <> id),
  CHECK ((attempt_number=1) = (previous_attempt_id IS NULL)),
  CHECK ((status='pending' AND version=1) OR (status<>'pending' AND version=2))
);
CREATE UNIQUE INDEX one_pending_student_verification ON public.student_verification_attempts(student_id) WHERE status='pending';
CREATE FUNCTION public.protect_verification_attempt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'pending' OR NEW.status NOT IN ('verified','rejected')
    OR NEW.id <> OLD.id OR NEW.student_id <> OLD.student_id OR NEW.campus_id <> OLD.campus_id
    OR NEW.attempt_number <> OLD.attempt_number OR NEW.previous_attempt_id IS DISTINCT FROM OLD.previous_attempt_id
    OR NEW.submitted_at <> OLD.submitted_at THEN RAISE EXCEPTION 'Verification attempts preserve their identity and final decisions'; END IF;
  NEW.version=OLD.version+1; RETURN NEW;
END $$;
CREATE TRIGGER protect_verification_attempt BEFORE UPDATE ON public.student_verification_attempts
  FOR EACH ROW EXECUTE FUNCTION public.protect_verification_attempt();
CREATE TRIGGER retain_verification_attempts BEFORE DELETE OR TRUNCATE ON public.student_verification_attempts
  FOR EACH STATEMENT EXECUTE FUNCTION public.immutable_access_audit();

CREATE TABLE public.student_verification_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL UNIQUE REFERENCES public.student_verification_attempts(id),
  actor_id uuid NOT NULL REFERENCES public.users(id),
  decision text NOT NULL CHECK (decision IN ('verified','rejected')),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 10 AND 1000),
  enrollment_attested boolean NOT NULL,
  manual_policy text NOT NULL CHECK (manual_policy IN ('disabled','local-external-attestation-v1')),
  target_version integer NOT NULL CHECK (target_version > 1),
  reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((decision='verified' AND enrollment_attested AND manual_policy='local-external-attestation-v1') OR (decision='rejected' AND NOT enrollment_attested))
);
CREATE TRIGGER immutable_verification_reviews BEFORE UPDATE OR DELETE OR TRUNCATE ON public.student_verification_reviews
  FOR EACH STATEMENT EXECUTE FUNCTION public.immutable_access_audit();
-- No historical attempts, decisions, eligibility rules or evidence are fabricated.
