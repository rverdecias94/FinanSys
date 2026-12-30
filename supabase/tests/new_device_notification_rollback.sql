-- ============================================================
-- Prueba con ROLLBACK de 20270113_new_device_notification.sql
-- Córrelo en el editor SQL: aplica la migración, verifica el comportamiento del
-- trigger con inserciones simuladas en active_sessions y REVIERTE todo (no deja nada).
-- No requiere datos de prueba: reutiliza un titular real existente.
-- ============================================================
BEGIN;

-- ── Migración (copia; el editor SQL no incluye archivos) ─────
CREATE OR REPLACE FUNCTION public.notification_default_enabled(p_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT p_type = ANY (ARRAY[
    'recurring_due', 'recurring_auto_registered', 'receivable_overdue', 'member_finance_activity',
    'stock_low', 'stock_out', 'member_stock_activity',
    'store_order_new', 'store_order_shipping',
    'member_joined',
    'plan_cycle', 'plan_payment_confirmed',
    'new_device',
    'admin_new_business', 'admin_payment_request', 'admin_free_subscription'
  ]);
$$;

CREATE OR REPLACE FUNCTION private.trg_notify_new_device()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF NEW.user_id = NEW.business_id
     AND NOT EXISTS (
       SELECT 1 FROM public.active_sessions a
       WHERE a.user_id = NEW.user_id AND a.id <> NEW.id
         AND a.device_label IS NOT DISTINCT FROM NEW.device_label
         AND a.revoked_at IS NULL
     ) THEN
    PERFORM private.push_notification(
      NEW.business_id, 'new_device', 'Nuevo dispositivo conectado',
      COALESCE(NULLIF(btrim(NEW.device_label), ''), 'Un dispositivo') || ' se conectó a tu cuenta.',
      jsonb_build_object('session_id', NEW.id), '/cuenta/dispositivos', 'warning',
      NULL, 'new_device:' || NEW.id, NULL
    );
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.trg_notify_new_device() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_notify_new_device ON public.active_sessions;
CREATE TRIGGER trg_notify_new_device
  AFTER INSERT ON public.active_sessions FOR EACH ROW
  EXECUTE FUNCTION private.trg_notify_new_device();

-- ── Pruebas ─────────────────────────────────────────────────
DO $$
DECLARE
  v_owner uuid;
  v_member uuid;
  v_s1 uuid := gen_random_uuid();
  v_s2 uuid := gen_random_uuid();
  v_s3 uuid := gen_random_uuid();
  v_n integer;
BEGIN
  -- Un titular real (dueño de un negocio) y, si existe, un miembro distinto.
  SELECT user_id INTO v_owner FROM public.business_settings LIMIT 1;
  IF v_owner IS NULL THEN
    RAISE NOTICE 'Sin titulares; no se puede probar el trigger. Objetos creados OK.';
    RETURN;
  END IF;
  SELECT id INTO v_member FROM auth.users WHERE id <> v_owner LIMIT 1;

  -- 1) Dispositivo nuevo del titular → genera 1 aviso new_device.
  INSERT INTO public.active_sessions (id, user_id, business_id, auth_session_id, device_label)
  VALUES (v_s1, v_owner, v_owner, gen_random_uuid(), '__TEST__ Linux · Firefox');
  SELECT count(*) INTO v_n FROM public.notifications
   WHERE business_id = v_owner AND type = 'new_device' AND dedupe_key = 'new_device:' || v_s1;
  IF v_n <> 1 THEN RAISE EXCEPTION 'Esperaba 1 aviso del titular, hay %', v_n; END IF;

  -- 2) Reloguear el MISMO equipo (misma etiqueta, sesión 1 viva) → NO genera otro aviso.
  INSERT INTO public.active_sessions (id, user_id, business_id, auth_session_id, device_label)
  VALUES (v_s2, v_owner, v_owner, gen_random_uuid(), '__TEST__ Linux · Firefox');
  SELECT count(*) INTO v_n FROM public.notifications
   WHERE business_id = v_owner AND type = 'new_device' AND dedupe_key = 'new_device:' || v_s2;
  IF v_n <> 0 THEN RAISE EXCEPTION 'El mismo equipo no debía avisar, hay %', v_n; END IF;

  -- 3) Sesión de un MIEMBRO (user_id <> business_id) → NO genera aviso.
  IF v_member IS NOT NULL THEN
    INSERT INTO public.active_sessions (id, user_id, business_id, auth_session_id, device_label)
    VALUES (v_s3, v_member, v_owner, gen_random_uuid(), '__TEST__ Android · Chrome');
    SELECT count(*) INTO v_n FROM public.notifications
     WHERE type = 'new_device' AND dedupe_key = 'new_device:' || v_s3;
    IF v_n <> 0 THEN RAISE EXCEPTION 'La sesión de miembro no debía avisar, hay %', v_n; END IF;
  END IF;

  RAISE NOTICE 'OK: trigger new_device correcto (titular avisa, mismo equipo y miembro no).';
END $$;

ROLLBACK;
