-- No operational destinations, fees or distance bands are seeded.
ALTER TABLE public.restaurant_campuses ADD COLUMN coverage_version uuid NOT NULL DEFAULT gen_random_uuid();
CREATE FUNCTION public.bump_delivery_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.version=OLD.version+1; RETURN NEW; END $$;
CREATE FUNCTION public.bump_coverage_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.coverage_version=gen_random_uuid(); RETURN NEW; END $$;
CREATE TRIGGER bump_coverage_version BEFORE UPDATE ON public.restaurant_campuses FOR EACH ROW EXECUTE FUNCTION public.bump_coverage_version();
CREATE TABLE public.campus_dropoffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campus_id text NOT NULL REFERENCES public.campuses(id),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  is_active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  UNIQUE(id,campus_id)
);
CREATE UNIQUE INDEX campus_dropoff_name ON public.campus_dropoffs(campus_id,lower(btrim(name)));
CREATE TRIGGER bump_dropoff_version BEFORE UPDATE ON public.campus_dropoffs FOR EACH ROW EXECUTE FUNCTION public.bump_delivery_version();
CREATE TABLE public.restaurant_delivery_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id),
  dropoff_id uuid NOT NULL,
  campus_id text NOT NULL,
  fee_minor integer NOT NULL CHECK (fee_minor>=0 AND fee_minor<10000),
  is_active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  FOREIGN KEY(dropoff_id,campus_id) REFERENCES public.campus_dropoffs(id,campus_id),
  UNIQUE(restaurant_id,dropoff_id), UNIQUE(id,restaurant_id,dropoff_id,campus_id)
);
CREATE TRIGGER bump_delivery_config_version BEFORE UPDATE ON public.restaurant_delivery_configs FOR EACH ROW EXECUTE FUNCTION public.bump_delivery_version();
CREATE TABLE public.delivery_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES public.student_profiles(user_id),
  student_verification_version integer NOT NULL CHECK (student_verification_version>0),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id),
  restaurant_name text NOT NULL,
  restaurant_version integer NOT NULL CHECK (restaurant_version>0),
  campus_id text NOT NULL REFERENCES public.campuses(id),
  coverage_version uuid NOT NULL,
  dropoff_id uuid NOT NULL,
  dropoff_name text NOT NULL,
  dropoff_version integer NOT NULL CHECK (dropoff_version>0),
  config_id uuid NOT NULL,
  config_version integer NOT NULL CHECK (config_version>0),
  subtotal_minor bigint NOT NULL CHECK (subtotal_minor>=0 AND subtotal_minor<=9007199254740991),
  fee_minor integer NOT NULL CHECK (fee_minor>=0 AND fee_minor<10000),
  total_minor bigint NOT NULL CHECK (total_minor=subtotal_minor+fee_minor AND total_minor<=9007199254740991),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  FOREIGN KEY(config_id,restaurant_id,dropoff_id,campus_id) REFERENCES public.restaurant_delivery_configs(id,restaurant_id,dropoff_id,campus_id),
  CHECK (expires_at>created_at)
);
CREATE INDEX owned_delivery_quotes ON public.delivery_quotes(student_id,id);
CREATE TABLE public.delivery_quote_items (
  quote_id uuid NOT NULL REFERENCES public.delivery_quotes(id),
  item_id uuid NOT NULL REFERENCES public.restaurant_menu_items(id),
  name text NOT NULL,
  quantity bigint NOT NULL CHECK (quantity>0 AND quantity<=9007199254740991),
  unit_price_minor integer NOT NULL CHECK (unit_price_minor>=0),
  item_version integer NOT NULL CHECK (item_version>0),
  PRIMARY KEY(quote_id,item_id)
);
-- Quotes contain no recipient/contact/instructions fields. They are not orders.
