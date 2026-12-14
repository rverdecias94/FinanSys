-- get_payment_state solo reconocía 'premium': los negocios Élite ('ultra') salían como «Sin cobro»
-- en el panel de admin (admin_list_businesses / admin_get_business_detail). Ahora cualquier plan de pago
-- (is_paid_plan_id) recorre el ciclo ok → due_soon → grace → blocked. Solo lo usan esos dos listados.
CREATE OR REPLACE FUNCTION public.get_payment_state(p_plan text, p_status text, p_end timestamp with time zone)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_lead integer;
  v_grace integer;
  v_now timestamptz := now();
BEGIN
  IF NOT COALESCE(public.is_paid_plan_id(p_plan), false) THEN RETURN 'free'; END IF;
  IF p_status = 'suspended' THEN RETURN 'blocked'; END IF;
  IF p_end IS NULL THEN RETURN 'ok'; END IF;
  SELECT reminder_lead_days, grace_days INTO v_lead, v_grace FROM public.billing_config WHERE id = 1;
  v_lead := COALESCE(v_lead, 7);
  v_grace := COALESCE(v_grace, 3);
  IF v_now <= p_end - make_interval(days => v_lead) THEN RETURN 'ok';
  ELSIF v_now <= p_end THEN RETURN 'due_soon';
  ELSIF v_now <= p_end + make_interval(days => v_grace) THEN RETURN 'grace';
  ELSE RETURN 'blocked';
  END IF;
END;
$function$;
