-- Synthetic, disabled accounts only. NULL hashes are not credentials.
-- There is no admin seed and no account here can authenticate.
-- Refuse identifier/email collisions rather than overwriting existing accounts.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.users u JOIN (VALUES
      ('14000000-0000-4000-8000-000000000001'::uuid, 'student.one@example.test', 'student'),
      ('14000000-0000-4000-8000-000000000002'::uuid, 'student.two@example.test', 'student'),
      ('14000000-0000-4000-8000-000000000003'::uuid, 'staff.one@example.test', 'restaurant-staff')
    ) AS s(id, email, role) ON u.id = s.id OR lower(u.email) = s.email
    WHERE u.id <> s.id OR u.email <> s.email OR u.role <> s.role
      OR u.account_status <> 'disabled' OR u.password_hash IS NOT NULL
  ) THEN RAISE EXCEPTION 'Synthetic seed identity collision'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.restaurants r JOIN (VALUES
      ('14000000-0000-4000-8000-000000000101'::uuid, 'Synthetic Campus Kitchen (development only)'),
      ('14000000-0000-4000-8000-000000000102'::uuid, 'Synthetic Music Kitchen (development only)')
    ) AS s(id, name) ON r.id = s.id WHERE r.name <> s.name
  ) THEN RAISE EXCEPTION 'Synthetic seed restaurant collision'; END IF;
END $$;

INSERT INTO public.users (id, email, display_name, role) VALUES
  ('14000000-0000-4000-8000-000000000001', 'student.one@example.test', 'Synthetic Student One', 'student'),
  ('14000000-0000-4000-8000-000000000002', 'student.two@example.test', 'Synthetic Student Two', 'student'),
  ('14000000-0000-4000-8000-000000000003', 'staff.one@example.test', 'Synthetic Staff One', 'restaurant-staff')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.student_profiles (user_id, campus_id) VALUES
  ('14000000-0000-4000-8000-000000000001', 'aau-4k'),
  ('14000000-0000-4000-8000-000000000002', 'yared-music-school')
ON CONFLICT (user_id) DO NOTHING;
INSERT INTO public.restaurants (id, name) VALUES
  ('14000000-0000-4000-8000-000000000101', 'Synthetic Campus Kitchen (development only)'),
  ('14000000-0000-4000-8000-000000000102', 'Synthetic Music Kitchen (development only)')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.restaurant_staff_memberships (user_id, restaurant_id) VALUES
  ('14000000-0000-4000-8000-000000000003', '14000000-0000-4000-8000-000000000101')
ON CONFLICT (user_id, restaurant_id) DO NOTHING;
INSERT INTO public.restaurant_campuses (restaurant_id, campus_id) VALUES
  ('14000000-0000-4000-8000-000000000101', 'aau-4k'),
  ('14000000-0000-4000-8000-000000000101', 'aau-5k'),
  ('14000000-0000-4000-8000-000000000101', 'aau-6k'),
  ('14000000-0000-4000-8000-000000000102', 'yared-music-school')
ON CONFLICT (restaurant_id, campus_id) DO NOTHING;
