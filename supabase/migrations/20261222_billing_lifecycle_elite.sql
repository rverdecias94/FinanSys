-- El ciclo de vencimientos solo cubría plan_id = 'premium'. Un Élite ('ultra') vencido se bloqueaba por
-- fecha (get_effective_plan_*), pero su status guardado seguía 'active' y no quedaba aviso en auditoría.
-- Ahora el cron diario y la reactivación por fecha usan is_paid_plan_id (premium y ultra).
-- Se mantiene la exención de system_admins. Idempotente (CREATE OR REPLACE).

CREATE OR REPLACE FUNCTION public.advance_billing_lifecycle()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_grace_days integer;
  v_suspended integer := 0;
BEGIN
  SELECT grace_days INTO v_grace_days FROM public.billing_config WHERE id = 1;
  v_grace_days := COALESCE(v_grace_days, 3);

  WITH s AS (
    UPDATE public.subscriptions
    SET status = 'suspended', updated_at = now()
    WHERE public.is_paid_plan_id(plan_id)
      AND status IN ('active', 'past_due')
      AND current_period_end IS NOT NULL
      AND now() > current_period_end + make_interval(days => v_grace_days)
      AND NOT EXISTS (SELECT 1 FROM public.system_admins sa WHERE sa.user_id = subscriptions.user_id)
    RETURNING user_id, current_period_end
  )
  INSERT INTO public.audit_logs (business_id, actor_id, user_id, user_email, action, resource, details, area)
  SELECT s.user_id, NULL, s.user_id, 'system@cron', 'Suscripción Suspendida (cron)', 'Suscripción',
         jsonb_build_object('period_end', s.current_period_end, 'reason', 'impago tras periodo de gracia'), 'Planes'
  FROM s;
  GET DIAGNOSTICS v_suspended = ROW_COUNT;

  WITH s2 AS (
    UPDATE public.subscriptions
    SET status = 'past_due', updated_at = now()
    WHERE public.is_paid_plan_id(plan_id)
      AND status = 'active'
      AND current_period_end IS NOT NULL
      AND now() > current_period_end
      AND now() <= current_period_end + make_interval(days => v_grace_days)
      AND NOT EXISTS (SELECT 1 FROM public.system_admins sa WHERE sa.user_id = subscriptions.user_id)
    RETURNING user_id, current_period_end
  )
  INSERT INTO public.audit_logs (business_id, actor_id, user_id, user_email, action, resource, details, area)
  SELECT s2.user_id, NULL, s2.user_id, 'system@cron', 'Pago Vencido (cron)', 'Suscripción',
         jsonb_build_object('period_end', s2.current_period_end), 'Planes'
  FROM s2;

  RETURN v_suspended;
END;
$function$;

-- Sin esto, fijar una nueva fecha a un Élite suspendido no lo reactivaría.
CREATE OR REPLACE FUNCTION public.admin_set_payment_date(p_business_id uuid, p_new_period_end timestamp with time zone)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  admin_email text;
  v_plan text;
BEGIN
  IF NOT public.is_system_admin() THEN
    RAISE EXCEPTION 'Solo un administrador del sistema' USING ERRCODE = 'P0001';
  END IF;
  IF p_business_id IS NULL OR p_new_period_end IS NULL THEN
    RAISE EXCEPTION 'Parámetros requeridos' USING ERRCODE = 'P0001';
  END IF;
  SELECT plan_id INTO v_plan FROM public.subscriptions WHERE user_id = p_business_id;
  IF v_plan IS NULL THEN
    RAISE EXCEPTION 'Negocio sin suscripción' USING ERRCODE = 'P0001';
  END IF;

  admin_email := public.get_current_user_email();

  UPDATE public.subscriptions
  SET current_period_end = p_new_period_end,
      status = CASE WHEN public.is_paid_plan_id(plan_id) AND p_new_period_end > now() THEN 'active' ELSE status END,
      updated_at = now()
  WHERE user_id = p_business_id;

  INSERT INTO public.audit_logs (business_id, actor_id, user_id, user_email, action, resource, details, area)
  VALUES (p_business_id, auth.uid(), auth.uid(), admin_email, 'Cambiar Fecha de Pago', 'Suscripción',
          jsonb_build_object('current_period_end', p_new_period_end), 'Planes');

  RETURN json_build_object('business_id', p_business_id, 'current_period_end', p_new_period_end);
END;
$function$;

NOTIFY pgrst, 'reload schema';
