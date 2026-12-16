-- Durable receipts only; no processing, history listing or cancellation endpoints.
ALTER TABLE public.delivery_quotes ADD CONSTRAINT quote_owned_context UNIQUE(id,student_id,restaurant_id,campus_id,dropoff_id);
CREATE TABLE public.student_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  public_reference text NOT NULL UNIQUE DEFAULT ('KE-'||replace(gen_random_uuid()::text,'-','')) CHECK(public_reference ~ '^KE-[0-9a-f]{32}$'),
  quote_id uuid NOT NULL UNIQUE,
  student_id uuid NOT NULL REFERENCES public.student_profiles(user_id),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id),
  campus_id text NOT NULL REFERENCES public.campuses(id),
  dropoff_id uuid NOT NULL REFERENCES public.campus_dropoffs(id),
  restaurant_name text NOT NULL,
  dropoff_name text NOT NULL,
  recipient_name text NOT NULL CHECK(char_length(btrim(recipient_name)) BETWEEN 1 AND 120),
  contact_phone text NOT NULL CHECK(char_length(contact_phone)<=40 AND contact_phone ~ '^\+?[0-9 ()-]+$' AND char_length(regexp_replace(contact_phone,'[^0-9]','','g')) BETWEEN 7 AND 15),
  handoff_instructions text NOT NULL DEFAULT '' CHECK(char_length(handoff_instructions)<=500),
  subtotal_minor bigint NOT NULL CHECK(subtotal_minor>=0 AND subtotal_minor<=9007199254740991),
  fee_minor integer NOT NULL CHECK(fee_minor>=0 AND fee_minor<10000),
  total_minor bigint NOT NULL CHECK(total_minor=subtotal_minor+fee_minor AND total_minor<=9007199254740991),
  status text NOT NULL DEFAULT 'Pending' CHECK(status='Pending'),
  payment_method text NOT NULL DEFAULT 'cash-on-delivery' CHECK(payment_method='cash-on-delivery'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(id,student_id),
  FOREIGN KEY(quote_id,student_id,restaurant_id,campus_id,dropoff_id) REFERENCES public.delivery_quotes(id,student_id,restaurant_id,campus_id,dropoff_id)
);
CREATE INDEX student_order_owner ON public.student_orders(student_id,public_reference);
CREATE TABLE public.student_order_items (
  order_id uuid NOT NULL REFERENCES public.student_orders(id),
  item_id uuid NOT NULL REFERENCES public.restaurant_menu_items(id),
  name text NOT NULL,
  image_url text NOT NULL DEFAULT '' CHECK(char_length(image_url)<=2048),
  quantity bigint NOT NULL CHECK(quantity>0 AND quantity<=9007199254740991),
  unit_price_minor integer NOT NULL CHECK(unit_price_minor>=0),
  line_total_minor bigint NOT NULL CHECK(line_total_minor>=0 AND line_total_minor<=9007199254740991 AND line_total_minor=quantity::numeric*unit_price_minor),
  PRIMARY KEY(order_id,item_id)
);
CREATE TABLE public.student_order_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE REFERENCES public.student_orders(id),
  actor_id uuid NOT NULL REFERENCES public.users(id),
  status text NOT NULL CHECK(status='Pending'),
  recorded_at timestamptz NOT NULL
);
CREATE TRIGGER immutable_initial_order_history BEFORE UPDATE OR DELETE OR TRUNCATE ON public.student_order_status_history
  FOR EACH STATEMENT EXECUTE FUNCTION public.immutable_access_audit();
CREATE TABLE public.student_order_submissions (
  student_id uuid NOT NULL REFERENCES public.student_profiles(user_id),
  operation_key uuid NOT NULL,
  request_hash text NOT NULL CHECK(request_hash ~ '^[0-9a-f]{64}$'),
  order_id uuid NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(student_id,operation_key),
  FOREIGN KEY(order_id,student_id) REFERENCES public.student_orders(id,student_id)
);
CREATE TRIGGER immutable_order_submission BEFORE UPDATE OR DELETE OR TRUNCATE ON public.student_order_submissions
  FOR EACH STATEMENT EXECUTE FUNCTION public.immutable_access_audit();
-- Personal handoff data lives only in the owned order; operation records hold a digest, not a second copy.
