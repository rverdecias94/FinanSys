-- ============================================================
-- Aviso «nuevo dispositivo conectado» en el centro de notificaciones.
--
-- Solo para la cuenta del TITULAR (active_sessions.user_id = business_id) y solo
-- cuando la etiqueta del dispositivo no coincide con otra sesión viva del usuario
-- (así reloguear el mismo equipo no genera ruido). El aviso es business-scoped:
-- el titular lo ve en sus demás equipos (actor_id = NULL, no se filtra al actor).
--
-- Requiere:
--   20261208_notifications_center.sql  (private.push_notification, notification_default_enabled)
--   20261209_notification_permissions.sql (push_notification fija required_permission por tipo;
--                                          'new_device' cae en el ELSE 'owner' → solo titular)
--   20270112_active_sessions.sql       (public.active_sessions)
-- Idempotente (CREATE OR REPLACE / DROP TRIGGER IF EXISTS). El trigger atrapa sus
-- errores: un aviso fallido nunca rompe el registro de sesión (login).
-- ============================================================

BEGIN;

-- 1. Default ON del tipo nuevo. Debe coincidir con `defaultOn` en
--    src/utils/notificationTypes.js (lo recuerda notificationTypes.test.js).
CREATE OR REPLACE FUNCTION public.notification_default_enabled(p_type text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT p_type = ANY (ARRAY[
    -- Finanzas / caja
    'recurring_due', 'recurring_auto_registered', 'receivable_overdue', 'member_finance_activity',
    -- Almacén / inventario
    'stock_low', 'stock_out', 'member_stock_activity',
    -- Tienda Élite
    'store_order_new', 'store_order_shipping',
    -- Equipo
    'member_joined',
    -- Plan
    'plan_cycle', 'plan_payment_confirmed',
    -- Sistema / datos
    'new_device',
    -- Admin
    'admin_new_business', 'admin_payment_request', 'admin_free_subscription'
  ]);
$$;

-- 2. Productor: al registrarse una sesión nueva del titular, avisa en su campana.
CREATE OR REPLACE FUNCTION private.trg_notify_new_device()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF NEW.user_id = NEW.business_id
     AND NOT EXISTS (
       SELECT 1 FROM public.active_sessions a
       WHERE a.user_id = NEW.user_id
         AND a.id <> NEW.id
         AND a.device_label IS NOT DISTINCT FROM NEW.device_label
         AND a.revoked_at IS NULL
     ) THEN
    PERFORM private.push_notification(
      NEW.business_id,
      'new_device',
      'Nuevo dispositivo conectado',
      COALESCE(NULLIF(btrim(NEW.device_label), ''), 'Un dispositivo') || ' se conectó a tu cuenta.',
      jsonb_build_object('session_id', NEW.id),
      '/cuenta/dispositivos',
      'warning',
      NULL,                       -- actor_id NULL: el titular SÍ debe verlo en sus otros equipos
      'new_device:' || NEW.id,    -- dedupe por sesión: equipos distintos = avisos distintos
      NULL                        -- required_permission lo fija push_notification a 'owner' por el tipo
    );
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.trg_notify_new_device() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_notify_new_device ON public.active_sessions;
CREATE TRIGGER trg_notify_new_device
  AFTER INSERT ON public.active_sessions
  FOR EACH ROW
  EXECUTE FUNCTION private.trg_notify_new_device();

COMMIT;
