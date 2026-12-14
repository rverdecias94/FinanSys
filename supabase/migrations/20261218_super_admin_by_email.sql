-- Superadministrador por correo: sin pagos, sin vencimientos, sin límites de plan.
--
-- Hallazgo (2026-12-13): la exención de system_admins de 20260621 quedó pisada por migraciones
-- posteriores. Hoy get_effective_plan_state y get_effective_plan_id NO la tienen: una cuenta de
-- superadmin con current_period_end (la de Roberto vence el 2026-12-26) pasaría a due_soon,
-- grace, blocked y los topes del servidor la tratarían como plan free pasado el periodo de gracia.
--
-- Esta migración:
--   1. Devuelve la exención a get_effective_plan_state / get_effective_plan_id / is_premium.
--   2. Crea public.set_super_admin(email, activo): la forma de marcar (o desmarcar) un correo.
--      Solo la puede ejecutar el rol de servicio / editor SQL: NO es invocable desde la app.
--   3. Cierra la escritura directa en system_admins desde la API (ya la bloqueaba RLS; ahora
--      tampoco hay permiso de tabla).
--   4. Normaliza a los superadmins existentes: Élite, activa, sin fecha de vencimiento.
-- Idempotente (CREATE OR REPLACE / UPDATE).
--
-- USO (SQL editor de Supabase):
--   select public.set_super_admin('correo@ejemplo.com');          -- marcar
--   select public.set_super_admin('correo@ejemplo.com', false);   -- quitar (no toca su plan)
-- La persona debe haberse registrado antes (existir en auth.users).

-- 1a) Estado de pago efectivo ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_effective_plan_state(target_business_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  sub record;
  v_lead_days integer;
  v_grace_days integer;
  v_state text;
  v_grace_until timestamptz;
  v_days_until_due integer;
  v_now timestamptz := now();
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = 'P0001';
  END IF;
  IF NOT (auth.uid() = target_business_id OR public.is_member_of_team(target_business_id) OR public.is_system_admin()) THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = 'P0001';
  END IF;

  SELECT bc.reminder_lead_days, bc.grace_days INTO v_lead_days, v_grace_days
  FROM public.billing_config bc WHERE bc.id = 1;
  v_lead_days := COALESCE(v_lead_days, 7);
  v_grace_days := COALESCE(v_grace_days, 3);

  -- Superadmin: siempre Élite y al día. Ni suspensión ni vencimiento le aplican.
  IF EXISTS (SELECT 1 FROM public.system_admins sa WHERE sa.user_id = target_business_id) THEN
    RETURN json_build_object(
      'plan_id', 'ultra', 'status', 'active',
      'payment_state', 'ok', 'current_period_end', NULL,
      'grace_until', NULL, 'days_until_due', NULL,
      'billing_cycle', 'monthly',
      'lead_days', v_lead_days, 'grace_days', v_grace_days
    );
  END IF;

  SELECT * INTO sub FROM public.subscriptions WHERE user_id = target_business_id LIMIT 1;

  IF EXISTS (
    SELECT 1 FROM public.account_status acc
    WHERE acc.user_id = target_business_id AND acc.status IN ('suspended','deleted')
  ) THEN
    RETURN json_build_object(
      'plan_id', COALESCE(sub.plan_id, 'free'), 'status', COALESCE(sub.status, 'active'),
      'payment_state', 'blocked', 'current_period_end', sub.current_period_end,
      'grace_until', NULL, 'days_until_due', NULL,
      'billing_cycle', COALESCE(sub.billing_cycle, 'monthly'),
      'lead_days', v_lead_days, 'grace_days', v_grace_days
    );
  END IF;

  IF sub.user_id IS NULL OR NOT public.is_paid_plan_id(sub.plan_id) THEN
    RETURN json_build_object(
      'plan_id', COALESCE(sub.plan_id, 'free'), 'status', COALESCE(sub.status, 'active'),
      'payment_state', 'free', 'current_period_end', sub.current_period_end,
      'grace_until', NULL, 'days_until_due', NULL,
      'billing_cycle', COALESCE(sub.billing_cycle, 'monthly'),
      'lead_days', v_lead_days, 'grace_days', v_grace_days
    );
  END IF;

  IF sub.current_period_end IS NULL THEN
    v_state := 'ok'; v_grace_until := NULL; v_days_until_due := NULL;
  ELSE
    v_grace_until := sub.current_period_end + make_interval(days => v_grace_days);
    v_days_until_due := CEIL(EXTRACT(EPOCH FROM (sub.current_period_end - v_now)) / 86400.0)::integer;
    IF v_now <= sub.current_period_end - make_interval(days => v_lead_days) THEN v_state := 'ok';
    ELSIF v_now <= sub.current_period_end THEN v_state := 'due_soon';
    ELSIF v_now <= v_grace_until THEN v_state := 'grace';
    ELSE v_state := 'blocked';
    END IF;
  END IF;

  IF sub.status = 'suspended' THEN v_state := 'blocked'; END IF;

  RETURN json_build_object(
    'plan_id', sub.plan_id,
    'status', sub.status,
    'payment_state', v_state,
    'current_period_end', sub.current_period_end,
    'grace_until', v_grace_until,
    'days_until_due', v_days_until_due,
    'billing_cycle', COALESCE(sub.billing_cycle, 'monthly'),
    'lead_days', v_lead_days,
    'grace_days', v_grace_days
  );
END;
$function$;

-- 1b) Plan efectivo para los topes del servidor ---------------------------------------------
CREATE OR REPLACE FUNCTION public.get_effective_plan_id(target_user uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_plan text;
  v_status text;
  v_end timestamptz;
  v_grace integer;
BEGIN
  -- Superadmin: Élite permanente, sin topes de plan.
  IF EXISTS (SELECT 1 FROM public.system_admins sa WHERE sa.user_id = target_user) THEN
    RETURN 'ultra';
  END IF;

  SELECT plan_id, status, current_period_end INTO v_plan, v_status, v_end
  FROM public.subscriptions WHERE user_id = target_user LIMIT 1;

  IF v_plan IS NULL THEN
    RETURN 'free';
  END IF;

  IF public.is_paid_plan_id(v_plan) THEN
    IF v_status = 'suspended' THEN
      RETURN 'free';
    END IF;
    IF v_end IS NOT NULL THEN
      SELECT grace_days INTO v_grace FROM public.billing_config WHERE id = 1;
      v_grace := COALESCE(v_grace, 3);
      IF now() > v_end + make_interval(days => v_grace) THEN
        RETURN 'free';
      END IF;
    END IF;
    RETURN v_plan;
  END IF;

  RETURN v_plan;
END;
$function$;

-- 1c) is_premium (equipo, RLS de team_members) ----------------------------------------------
CREATE OR REPLACE FUNCTION public.is_premium(check_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  sub record;
BEGIN
  IF EXISTS (SELECT 1 FROM public.system_admins sa WHERE sa.user_id = check_user_id) THEN
    RETURN TRUE;
  END IF;

  SELECT * INTO sub FROM public.subscriptions WHERE user_id = check_user_id;
  IF sub.user_id IS NULL THEN
    RETURN FALSE;
  END IF;

  IF public.is_paid_plan_id(sub.plan_id) AND sub.status = 'active' THEN
    RETURN TRUE;
  END IF;

  IF sub.status = 'trial' AND sub.trial_end_at IS NOT NULL AND sub.trial_end_at > NOW() THEN
    RETURN TRUE;
  END IF;

  RETURN FALSE;
END;
$function$;

-- 2) Marcar / desmarcar un correo como superadmin -------------------------------------------
CREATE OR REPLACE FUNCTION public.set_super_admin(p_email text, p_enabled boolean DEFAULT true)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_user uuid;
BEGIN
  SELECT u.id INTO v_user
  FROM auth.users u
  WHERE lower(u.email) = lower(btrim(p_email))
  LIMIT 1;

  IF v_user IS NULL THEN
    RAISE EXCEPTION 'No existe ninguna cuenta con el correo % (la persona debe registrarse primero)', p_email;
  END IF;

  IF NOT p_enabled THEN
    DELETE FROM public.system_admins WHERE user_id = v_user;
    RETURN format('Quitado como superadmin: %s (su plan no se modificó)', p_email);
  END IF;

  INSERT INTO public.system_admins (user_id, role)
  VALUES (v_user, 'super_admin')
  ON CONFLICT (user_id) DO UPDATE SET role = 'super_admin';

  -- Su propio negocio: Élite, activo y sin vencimiento.
  INSERT INTO public.subscriptions (user_id, plan_id, status, current_period_end, billing_cycle, source, admin_notes)
  VALUES (v_user, 'ultra', 'active', NULL, 'monthly', 'manual', 'Superadmin del sistema (sin vencimiento)')
  ON CONFLICT (user_id) DO UPDATE
    SET plan_id = 'ultra', status = 'active', current_period_end = NULL,
        admin_notes = 'Superadmin del sistema (sin vencimiento)', updated_at = now();

  -- Nunca bloqueado ni suspendido.
  DELETE FROM public.account_status WHERE user_id = v_user AND status IN ('suspended', 'deleted');

  RETURN format('Superadmin activo: %s', p_email);
END;
$function$;

REVOKE ALL ON FUNCTION public.set_super_admin(text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_super_admin(text, boolean) TO service_role;

-- 3) La API no escribe en system_admins -----------------------------------------------------
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.system_admins FROM anon, authenticated;
REVOKE ALL ON public.system_admins FROM anon;

-- 4) Normalizar superadmins existentes ------------------------------------------------------
UPDATE public.subscriptions
SET plan_id = 'ultra', status = 'active', current_period_end = NULL, updated_at = now()
WHERE user_id IN (SELECT user_id FROM public.system_admins)
  AND (plan_id IS DISTINCT FROM 'ultra' OR status IS DISTINCT FROM 'active' OR current_period_end IS NOT NULL);

NOTIFY pgrst, 'reload schema';
