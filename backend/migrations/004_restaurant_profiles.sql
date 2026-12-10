-- Existing restaurant names/approval/coverage stay untouched. Missing business
-- details remain NULL, presented as empty strings by the profile DTO.
ALTER TABLE public.restaurants
  ADD COLUMN email text CHECK (email IS NULL OR char_length(email) <= 254),
  ADD COLUMN location text CHECK (location IS NULL OR char_length(location) <= 300),
  ADD COLUMN opening_hours text CHECK (opening_hours IS NULL OR char_length(opening_hours) <= 200),
  ADD COLUMN cuisine_type text CHECK (cuisine_type IS NULL OR char_length(cuisine_type) <= 120),
  ADD COLUMN profile_version integer NOT NULL DEFAULT 1 CHECK (profile_version > 0);

CREATE FUNCTION public.bump_restaurant_profile_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.profile_version = OLD.profile_version + 1;
  RETURN NEW;
END $$;
CREATE TRIGGER bump_restaurant_profile_version
  BEFORE UPDATE OF name, email, location, opening_hours, cuisine_type ON public.restaurants
  FOR EACH ROW EXECUTE FUNCTION public.bump_restaurant_profile_version();
