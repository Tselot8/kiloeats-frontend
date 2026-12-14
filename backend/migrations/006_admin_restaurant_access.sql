-- Internal provenance only. No public application/onboarding endpoint is added.
-- Existing records deliberately retain unknown applicant/reviewer provenance.
ALTER TABLE public.restaurants
  ADD COLUMN applicant_user_id uuid REFERENCES public.users(id),
  ADD COLUMN approval_version integer NOT NULL DEFAULT 1 CHECK (approval_version > 0);
CREATE FUNCTION public.bump_restaurant_approval_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.approval_version = OLD.approval_version + 1;
  RETURN NEW;
END $$;
CREATE TRIGGER bump_restaurant_approval_version BEFORE UPDATE OF approval_status, applicant_user_id ON public.restaurants
  FOR EACH ROW EXECUTE FUNCTION public.bump_restaurant_approval_version();

ALTER TABLE public.restaurant_staff_memberships
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  ADD COLUMN revoked_at timestamptz,
  ADD CONSTRAINT membership_revoked_status CHECK (revoked_at IS NULL OR approval_status = 'rejected');
CREATE FUNCTION public.bump_membership_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.user_id <> OLD.user_id OR NEW.restaurant_id <> OLD.restaurant_id THEN
    RAISE EXCEPTION 'Membership identity is immutable';
  END IF;
  NEW.version = OLD.version + 1;
  RETURN NEW;
END $$;
CREATE TRIGGER bump_membership_version BEFORE UPDATE ON public.restaurant_staff_memberships
  FOR EACH ROW EXECUTE FUNCTION public.bump_membership_version();

CREATE TABLE public.restaurant_access_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES public.users(id),
  actor_kind text NOT NULL CHECK (actor_kind IN ('admin','local-provisioning')),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id),
  target_user_id uuid REFERENCES public.users(id),
  action text NOT NULL CHECK (action IN ('restaurant-approved','restaurant-rejected','staff-assigned','staff-revoked')),
  reason text NOT NULL CHECK (char_length(reason) <= 1000),
  previous_status text CHECK (previous_status IN ('pending','approved','rejected')),
  status text NOT NULL CHECK (status IN ('approved','rejected')),
  target_version integer NOT NULL CHECK (target_version > 0),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((actor_kind = 'admin' AND actor_user_id IS NOT NULL) OR (actor_kind = 'local-provisioning' AND actor_user_id IS NULL)),
  CHECK ((action IN ('staff-assigned','staff-revoked') AND target_user_id IS NOT NULL) OR (action IN ('restaurant-approved','restaurant-rejected') AND target_user_id IS NULL)),
  CHECK (action NOT IN ('restaurant-rejected','staff-revoked') OR char_length(btrim(reason)) >= 10),
  CHECK ((action IN ('restaurant-approved','staff-assigned') AND status = 'approved') OR (action IN ('restaurant-rejected','staff-revoked') AND status = 'rejected'))
);
CREATE INDEX restaurant_access_audit_target ON public.restaurant_access_audit(restaurant_id,recorded_at,id);
CREATE FUNCTION public.immutable_access_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Access audit records are append-only';
END $$;
CREATE TRIGGER immutable_access_audit BEFORE UPDATE OR DELETE OR TRUNCATE ON public.restaurant_access_audit
  FOR EACH STATEMENT EXECUTE FUNCTION public.immutable_access_audit();
