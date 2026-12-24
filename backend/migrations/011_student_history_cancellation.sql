ALTER TABLE public.student_orders DROP CONSTRAINT student_orders_status_check;
ALTER TABLE public.student_orders ADD CONSTRAINT student_orders_status_check CHECK(status IN ('Pending','Accepted','Ready','Delivered','Declined','Cancelled'));
ALTER TABLE public.student_order_status_history DROP CONSTRAINT order_history_transition;
ALTER TABLE public.student_order_status_history ADD CONSTRAINT order_history_transition CHECK((
 (order_version=1 AND previous_status IS NULL AND status='Pending' AND reason='') OR
 (order_version=2 AND previous_status='Pending' AND status IN ('Accepted','Declined','Cancelled') AND
  ((status IN ('Accepted','Cancelled') AND reason='') OR (status='Declined' AND char_length(btrim(reason)) BETWEEN 1 AND 500))) OR
 (order_version=3 AND previous_status='Accepted' AND status='Ready' AND reason='') OR
 (order_version=4 AND previous_status='Ready' AND status='Delivered' AND reason='')
) IS TRUE);
CREATE OR REPLACE FUNCTION public.protect_order_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (to_jsonb(NEW)-'status'-'version') IS DISTINCT FROM (to_jsonb(OLD)-'status'-'version') THEN
   RAISE EXCEPTION 'Order snapshots are immutable';
 END IF;
 IF NEW.version<>OLD.version+1 OR NOT (
   (OLD.status='Pending' AND NEW.status IN ('Accepted','Declined','Cancelled')) OR
   (OLD.status='Accepted' AND NEW.status='Ready') OR
   (OLD.status='Ready' AND NEW.status='Delivered')) THEN
   RAISE EXCEPTION 'Invalid order transition';
 END IF;
 RETURN NEW;
END $$;
CREATE INDEX student_order_page ON public.student_orders(student_id,created_at DESC,id DESC);
-- Existing receipts, amounts and append-only decisions are retained unchanged.
