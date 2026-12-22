ALTER TABLE public.student_orders DROP CONSTRAINT student_orders_status_check;
ALTER TABLE public.student_orders ADD CONSTRAINT student_orders_status_check CHECK(status IN ('Pending','Accepted','Ready','Delivered','Declined'));
ALTER TABLE public.student_orders ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK(version BETWEEN 1 AND 4);
ALTER TABLE public.student_order_status_history DROP CONSTRAINT student_order_status_history_order_id_key;
ALTER TABLE public.student_order_status_history DROP CONSTRAINT student_order_status_history_status_check;
ALTER TABLE public.student_order_status_history ADD COLUMN previous_status text;
ALTER TABLE public.student_order_status_history ADD COLUMN reason text NOT NULL DEFAULT '';
ALTER TABLE public.student_order_status_history ADD COLUMN order_version integer NOT NULL DEFAULT 1;
ALTER TABLE public.student_order_status_history ADD CONSTRAINT order_history_version UNIQUE(order_id,order_version);
ALTER TABLE public.student_order_status_history ADD CONSTRAINT order_history_transition CHECK((
 (order_version=1 AND previous_status IS NULL AND status='Pending' AND reason='') OR
 (order_version=2 AND previous_status='Pending' AND status IN ('Accepted','Declined') AND
   ((status='Accepted' AND reason='') OR (status='Declined' AND char_length(btrim(reason)) BETWEEN 1 AND 500))) OR
 (order_version=3 AND previous_status='Accepted' AND status='Ready' AND reason='') OR
 (order_version=4 AND previous_status='Ready' AND status='Delivered' AND reason='')
) IS TRUE);
CREATE INDEX restaurant_order_page ON public.student_orders(restaurant_id,created_at DESC,id DESC);
CREATE FUNCTION public.protect_order_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (to_jsonb(NEW)-'status'-'version') IS DISTINCT FROM (to_jsonb(OLD)-'status'-'version') THEN
   RAISE EXCEPTION 'Order snapshots are immutable';
 END IF;
 IF NEW.version<>OLD.version+1 OR NOT (
   (OLD.status='Pending' AND NEW.status IN ('Accepted','Declined')) OR
   (OLD.status='Accepted' AND NEW.status='Ready') OR
   (OLD.status='Ready' AND NEW.status='Delivered')) THEN
   RAISE EXCEPTION 'Invalid order transition';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER protect_order_snapshot BEFORE UPDATE ON public.student_orders FOR EACH ROW EXECUTE FUNCTION public.protect_order_snapshot();
CREATE TRIGGER immutable_order_item_snapshot BEFORE UPDATE OR DELETE OR TRUNCATE ON public.student_order_items FOR EACH STATEMENT EXECUTE FUNCTION public.immutable_access_audit();
-- Existing initial history records remain untouched. The existing append-only
-- trigger applies to all subsequent history too. Delivery never changes payment.
