CREATE TABLE public.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL CHECK (email = btrim(email) AND length(email) > 0),
  display_name text NOT NULL CHECK (length(btrim(display_name)) > 0),
  password_hash text CHECK (password_hash IS NULL OR length(btrim(password_hash)) > 0),
  account_status text NOT NULL DEFAULT 'disabled' CHECK (account_status IN ('active', 'disabled')),
  role text NOT NULL CHECK (role IN ('student', 'restaurant-staff', 'admin')),
  email_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, role),
  CHECK (account_status <> 'active' OR password_hash IS NOT NULL)
);
CREATE UNIQUE INDEX users_email_unique ON public.users (lower(email));

CREATE TABLE public.campuses (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text NOT NULL UNIQUE CHECK (length(btrim(name)) > 0)
);

-- Enrollment verification is deliberately independent from email ownership.
-- No evidence, expiry, email-domain or retention policy is implied here.
CREATE TABLE public.student_profiles (
  user_id uuid PRIMARY KEY,
  user_role text NOT NULL DEFAULT 'student' CHECK (user_role = 'student'),
  campus_id text NOT NULL REFERENCES public.campuses(id) ON DELETE RESTRICT,
  verification_status text NOT NULL DEFAULT 'not-submitted'
    CHECK (verification_status IN ('not-submitted', 'pending', 'verified', 'rejected')),
  FOREIGN KEY (user_id, user_role) REFERENCES public.users(id, role) ON DELETE RESTRICT
);
CREATE INDEX student_profiles_campus ON public.student_profiles(campus_id);

CREATE TABLE public.restaurants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  approval_status text NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.restaurant_staff_memberships (
  user_id uuid NOT NULL,
  user_role text NOT NULL DEFAULT 'restaurant-staff' CHECK (user_role = 'restaurant-staff'),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  approval_status text NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, restaurant_id),
  FOREIGN KEY (user_id, user_role) REFERENCES public.users(id, role) ON DELETE RESTRICT
);
CREATE INDEX restaurant_staff_by_restaurant ON public.restaurant_staff_memberships(restaurant_id);

CREATE TABLE public.restaurant_campuses (
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE RESTRICT,
  campus_id text NOT NULL REFERENCES public.campuses(id) ON DELETE RESTRICT,
  PRIMARY KEY (restaurant_id, campus_id)
);
CREATE INDEX restaurant_coverage_by_campus ON public.restaurant_campuses(campus_id);
