CREATE TABLE public.restaurant_menu_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  description text NOT NULL CHECK (char_length(btrim(description)) BETWEEN 1 AND 2000),
  price_minor integer NOT NULL CHECK (price_minor >= 0),
  image_url text NOT NULL DEFAULT '' CHECK (char_length(image_url) <= 2048 AND (image_url = '' OR image_url ~* '^https?://[^[:space:]]+$')),
  is_available boolean NOT NULL DEFAULT true,
  archived_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (restaurant_id, id),
  CHECK (archived_at IS NULL OR NOT is_available)
);
CREATE INDEX restaurant_menu_active ON public.restaurant_menu_items (restaurant_id, created_at, id) WHERE archived_at IS NULL;

CREATE FUNCTION public.bump_restaurant_menu_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.restaurant_id <> OLD.restaurant_id THEN
    RAISE EXCEPTION 'Menu ownership and identity are immutable';
  END IF;
  NEW.version = OLD.version + 1;
  NEW.updated_at = clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER bump_restaurant_menu_version BEFORE UPDATE ON public.restaurant_menu_items
  FOR EACH ROW EXECUTE FUNCTION public.bump_restaurant_menu_version();

-- A receipt belongs to one actor, restaurant and operation. No name-based identity.
-- Kept durably; retention/cleanup policy is deliberately not invented here.
CREATE TABLE public.restaurant_menu_creations (
  actor_id uuid NOT NULL REFERENCES public.users(id),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id),
  operation_key uuid NOT NULL,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  item_id uuid NOT NULL,
  result jsonb NOT NULL CHECK (jsonb_typeof(result) = 'object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (actor_id, restaurant_id, operation_key),
  FOREIGN KEY (restaurant_id, item_id) REFERENCES public.restaurant_menu_items(restaurant_id, id)
);
