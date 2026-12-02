-- Solicitud de pago desde /pago-atrasado (plan vencido).
--
-- 1) request_plan_change acepta pedir el MISMO plan cuando el pago está en
--    gracia o bloqueado (= renovación). Antes devolvía "El negocio ya tiene ese
--    plan activo" y el titular vencido no podía pedir renovar.
-- 2) Aviso push al admin al crear CUALQUIER solicitud de plan (nueva o
--    renovación), reutilizando la Edge Function notify-admin-new-user vía pg_net
--    (mismo mecanismo que el aviso de alta free). Marca anti-duplicado.
-- 3) Número de WhatsApp del admin en billing_config (opcional) para que el
--    titular abra el chat directo con el mensaje prefabricado.

-- ---------------------------------------------------------------------------
-- Columnas
-- ---------------------------------------------------------------------------
ALTER TABLE public.plan_change_requests
  ADD COLUMN IF NOT EXISTS admin_notified_at timestamptz;

COMMENT ON COLUMN public.plan_change_requests.admin_notified_at IS
  'Momento en que se envió el push al admin por esta solicitud (null = aún no).';

ALTER TABLE public.billing_config
  ADD COLUMN IF NOT EXISTS admin_whatsapp text;

COMMENT ON COLUMN public.billing_config.admin_whatsapp IS
  'WhatsApp del admin (solo dígitos, con código de país) para solicitudes de pago. Null = el titular elige el contacto.';

-- ---------------------------------------------------------------------------
-- 1) request_plan_change: permitir renovación del mismo plan si está vencido
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.request_plan_change(
  target_plan_id text,
  requested_months integer DEFAULT 1,
  contact_phone text DEFAULT NULL::text,
  payment_method text DEFAULT NULL::text,
  payment_reference text DEFAULT NULL::text,
  user_notes text DEFAULT NULL::text,
  billing_cycle text DEFAULT NULL::text,
  contact_name text DEFAULT NULL::text
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
SET row_security TO 'off'
AS $function$
DECLARE
  v_business_id uuid;
  current_plan text;
  request_id uuid;
  current_email text;
  v_cycle text;
  v_months integer;
  v_amount numeric;
  v_name text;
  v_payment_state text;
  v_is_renewal boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = 'P0001';
  END IF;

  v_business_id := public.get_current_business_id();
  IF v_business_id IS NULL OR v_business_id <> auth.uid() THEN
    RAISE EXCEPTION 'Solo el propietario puede solicitar cambios de plan' USING ERRCODE = 'P0001';
  END IF;

  IF target_plan_id IS NULL OR NOT public.is_paid_plan_id(target_plan_id) THEN
    RAISE EXCEPTION 'Solo se permiten solicitudes manuales para Negocio o Élite' USING ERRCODE = 'P0001';
  END IF;

  v_name := NULLIF(trim(contact_name), '');
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'El nombre del cliente es obligatorio' USING ERRCODE = 'P0001';
  END IF;

  IF NULLIF(trim(contact_phone), '') IS NULL THEN
    RAISE EXCEPTION 'El teléfono de contacto es obligatorio' USING ERRCODE = 'P0001';
  END IF;

  IF NULLIF(trim(payment_method), '') IS NULL THEN
    RAISE EXCEPTION 'La forma de pago es obligatoria' USING ERRCODE = 'P0001';
  END IF;

  v_cycle := NULLIF(trim(billing_cycle), '');
  IF v_cycle IS NOT NULL AND v_cycle NOT IN ('monthly', 'annual') THEN
    RAISE EXCEPTION 'Ciclo de facturación inválido (usa mensual o anual)' USING ERRCODE = 'P0001';
  END IF;
  IF v_cycle IS NULL THEN
    IF requested_months IS NULL OR requested_months < 1 THEN requested_months := 1; END IF;
    v_cycle := CASE
      WHEN requested_months >= 12 THEN 'annual'
      ELSE 'monthly'
    END;
  END IF;
  v_months := public.billing_cycle_months(v_cycle);
  v_amount := public.plan_price_for_cycle(target_plan_id, v_cycle);

  SELECT COALESCE(s.plan_id, 'free') INTO current_plan
  FROM public.subscriptions s
  WHERE s.user_id = v_business_id
  LIMIT 1;
  current_plan := COALESCE(current_plan, 'free');

  IF current_plan = target_plan_id THEN
    -- Renovación: solo si el pago ya venció (gracia) o está bloqueado.
    -- Antes de vencer no se permite (aprobar reinicia el periodo desde hoy
    -- y se perderían los días restantes).
    v_payment_state := public.get_effective_plan_state(v_business_id)->>'payment_state';
    IF v_payment_state IN ('grace', 'blocked') THEN
      v_is_renewal := true;
    ELSE
      RAISE EXCEPTION 'El negocio ya tiene ese plan activo' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.plan_change_requests pcr
    WHERE pcr.business_id = v_business_id AND pcr.status = 'pending'
  ) THEN
    RAISE EXCEPTION 'Ya existe una solicitud pendiente para este negocio' USING ERRCODE = 'P0001';
  END IF;

  current_email := public.get_current_user_email();

  INSERT INTO public.plan_change_requests (
    business_id, requested_by, requested_plan_id, current_plan_id,
    requested_months, billing_cycle, requested_amount,
    contact_name, contact_phone, contact_email, payment_method, payment_reference, user_notes
  )
  VALUES (
    v_business_id, auth.uid(), target_plan_id, current_plan,
    v_months, v_cycle, v_amount,
    v_name, NULLIF(trim(contact_phone), ''), NULLIF(current_email, ''),
    NULLIF(trim(payment_method), ''), NULLIF(trim(payment_reference), ''), NULLIF(trim(user_notes), '')
  )
  RETURNING id INTO request_id;

  INSERT INTO public.audit_logs (business_id, actor_id, user_id, user_email, action, resource, details, area)
  VALUES (
    v_business_id, auth.uid(), auth.uid(), current_email,
    CASE WHEN v_is_renewal THEN 'Solicitar Renovación' ELSE 'Solicitar Plan' END,
    CASE WHEN target_plan_id = 'ultra' THEN 'Plan Élite' ELSE 'Plan Negocio' END,
    jsonb_build_object(
      'request_id', request_id, 'current_plan', current_plan, 'requested_plan', target_plan_id,
      'billing_cycle', v_cycle, 'requested_months', v_months, 'requested_amount', v_amount,
      'contact_name', v_name, 'is_renewal', v_is_renewal
    ),
    'Planes'
  );

  RETURN json_build_object(
    'request_id', request_id, 'status', 'pending',
    'billing_cycle', v_cycle, 'amount', v_amount, 'plan_id', target_plan_id,
    'is_renewal', v_is_renewal
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.request_plan_change(text, integer, text, text, text, text, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.request_plan_change(text, integer, text, text, text, text, text, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2) Push al admin al crear una solicitud de plan
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_admins_on_plan_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, private
AS $$
DECLARE
  conf private.push_hook_config%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' OR NEW.status IS DISTINCT FROM 'pending' THEN
    RETURN NEW;
  END IF;

  SELECT * INTO conf FROM private.push_hook_config WHERE id = 1;
  IF NOT FOUND THEN
    -- Sin secreto configurado: nunca bloquear la solicitud.
    RETURN NEW;
  END IF;

  PERFORM net.http_post(
    url := conf.function_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-push-hook-secret', conf.hook_secret
    ),
    body := jsonb_build_object(
      'kind', 'plan_request',
      'request_id', NEW.id,
      'source', 'db_trigger'
    )
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- El aviso es secundario: si pg_net falla, la solicitud se guarda igual.
  RAISE WARNING 'notify_admins_on_plan_request: %', SQLERRM;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_admins_on_plan_request() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS trg_notify_admins_plan_request ON public.plan_change_requests;
CREATE TRIGGER trg_notify_admins_plan_request
  AFTER INSERT ON public.plan_change_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_admins_on_plan_request();

COMMENT ON FUNCTION public.notify_admins_on_plan_request() IS
  'Tras INSERT en plan_change_requests, llama a la Edge Function notify-admin-new-user (kind=plan_request).';

-- ---------------------------------------------------------------------------
-- 3) WhatsApp del admin
-- ---------------------------------------------------------------------------

-- Lectura para cualquier usuario autenticado (lo usa /pago-atrasado).
CREATE OR REPLACE FUNCTION public.get_payment_contact()
RETURNS json
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE v text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = 'P0001';
  END IF;
  SELECT NULLIF(trim(bc.admin_whatsapp), '') INTO v FROM public.billing_config bc WHERE bc.id = 1;
  RETURN json_build_object('whatsapp', v);
END;
$$;
REVOKE ALL ON FUNCTION public.get_payment_contact() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_payment_contact() TO authenticated;

-- El admin la ve junto al resto de la config.
CREATE OR REPLACE FUNCTION public.admin_get_billing_config()
RETURNS json LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp SET row_security = off
AS $$
DECLARE v json;
BEGIN
  IF NOT public.is_system_admin() THEN
    RAISE EXCEPTION 'Solo un administrador del sistema' USING ERRCODE = 'P0001';
  END IF;
  SELECT json_build_object(
    'reminder_lead_days', reminder_lead_days,
    'grace_days', grace_days,
    'admin_whatsapp', admin_whatsapp,
    'updated_at', updated_at
  )
  INTO v FROM public.billing_config WHERE id = 1;
  RETURN COALESCE(v, json_build_object('reminder_lead_days', 7, 'grace_days', 3, 'admin_whatsapp', NULL));
END;
$$;
REVOKE ALL ON FUNCTION public.admin_get_billing_config() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_billing_config() TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_set_payment_whatsapp(p_whatsapp text)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET row_security = off
AS $$
DECLARE
  v_digits text;
  admin_email text;
BEGIN
  IF NOT public.is_system_admin() THEN
    RAISE EXCEPTION 'Solo un administrador del sistema' USING ERRCODE = 'P0001';
  END IF;
  v_digits := NULLIF(regexp_replace(COALESCE(p_whatsapp, ''), '\D', '', 'g'), '');
  IF v_digits IS NOT NULL AND (length(v_digits) < 8 OR length(v_digits) > 15) THEN
    RAISE EXCEPTION 'Número de WhatsApp inválido (8 a 15 dígitos, con código de país)' USING ERRCODE = 'P0001';
  END IF;
  admin_email := public.get_current_user_email();
  INSERT INTO public.billing_config (id, admin_whatsapp, updated_at)
  VALUES (1, v_digits, now())
  ON CONFLICT (id) DO UPDATE SET admin_whatsapp = excluded.admin_whatsapp, updated_at = now();
  INSERT INTO public.audit_logs (business_id, actor_id, user_id, user_email, action, resource, details, area)
  VALUES (auth.uid(), auth.uid(), auth.uid(), admin_email, 'Configurar Facturación', 'WhatsApp de cobro',
    jsonb_build_object('admin_whatsapp', v_digits), 'Planes');
  RETURN json_build_object('admin_whatsapp', v_digits);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_set_payment_whatsapp(text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_payment_whatsapp(text) TO authenticated;
