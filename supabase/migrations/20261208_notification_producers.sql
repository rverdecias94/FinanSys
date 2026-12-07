-- ============================================================
-- Centro de notificaciones (Fase 3: productores)
-- Fecha: 2026-12-08
-- Requiere: 20261208_notifications_center.sql (private.push_notification).
-- ============================================================
-- Triggers SECURITY DEFINER que insertan avisos en `notifications` respetando las
-- preferencias del negocio. REGLA: un aviso fallido NUNCA debe romper la operación
-- de negocio → todas las funciones atrapan sus errores (EXCEPTION WHEN OTHERS).
--
--  Tienda ........ store_order_new, store_order_shipping
--  Almacén ....... stock_low, stock_out, member_stock_activity
--  Finanzas ...... member_finance_activity, recurring_auto_registered (cron)
--  Equipo ........ member_joined
--  Plan .......... plan_payment_confirmed
--  Admin ......... admin_new_business, admin_payment_request
--
-- admin_free_subscription NO tiene productor propio: coincide con el alta de negocio
-- (admin_new_business) y ya existe el push del admin (20261108); evita avisar dos veces.
-- ============================================================

BEGIN;

-- Etiqueta legible de quien actúa (email del usuario autenticado).
CREATE OR REPLACE FUNCTION private.actor_label(p_uid uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT COALESCE((SELECT u.email FROM auth.users u WHERE u.id = p_uid), 'Un miembro del equipo');
$$;
REVOKE ALL ON FUNCTION private.actor_label(uuid) FROM PUBLIC, anon, authenticated;

-- Día local de Cuba (para dedupe diario).
CREATE OR REPLACE FUNCTION private.havana_day()
RETURNS text
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT to_char(now() AT TIME ZONE 'America/Havana', 'YYYY-MM-DD');
$$;
REVOKE ALL ON FUNCTION private.havana_day() FROM PUBLIC, anon, authenticated;

-- ── Tienda Élite ─────────────────────────────────────────────

CREATE OR REPLACE FUNCTION private.trg_notify_store_order_new()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF NEW.source = 'tienda' AND NEW.status = 'pending' THEN
    PERFORM private.push_notification(
      NEW.business_id,
      'store_order_new',
      'Nuevo pedido de ' || COALESCE(NULLIF(btrim(NEW.customer_name), ''), 'un cliente'),
      CASE WHEN NEW.delivery_method = 'shipping' THEN 'Entrega a domicilio · ' ELSE 'Recoge en tienda · ' END
        || 'revísalo y acéptalo.',
      jsonb_build_object('order_id', NEW.id, 'order_number', NEW.order_number),
      '/mi-tienda',
      'success',
      NULL,
      'store_order:' || NEW.id,
      NULL
    );
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.trg_notify_store_order_new() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_notify_store_order_new ON public.catalog_orders;
CREATE TRIGGER trg_notify_store_order_new
  AFTER INSERT ON public.catalog_orders
  FOR EACH ROW
  EXECUTE FUNCTION private.trg_notify_store_order_new();

-- Pedido aceptado con mensajería: queda pendiente coordinar la entrega.
CREATE OR REPLACE FUNCTION private.trg_notify_store_order_shipping()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF NEW.source = 'tienda'
     AND NEW.status = 'accepted'
     AND OLD.status IS DISTINCT FROM 'accepted'
     AND NEW.delivery_method = 'shipping' THEN
    PERFORM private.push_notification(
      NEW.business_id,
      'store_order_shipping',
      'Coordina la entrega: ' || COALESCE(NULLIF(btrim(NEW.customer_name), ''), 'cliente'),
      'Pedido aceptado con mensajería. Escribe al cliente para acordar la entrega.',
      jsonb_build_object('order_id', NEW.id, 'order_number', NEW.order_number),
      '/mi-tienda',
      'warning',
      NULL,
      'store_shipping:' || NEW.id,
      NULL
    );
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.trg_notify_store_order_shipping() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_notify_store_order_shipping ON public.catalog_orders;
CREATE TRIGGER trg_notify_store_order_shipping
  AFTER UPDATE OF status ON public.catalog_orders
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION private.trg_notify_store_order_shipping();

-- ── Almacén: stock bajo / agotado (solo al CRUZAR el umbral) ──

CREATE OR REPLACE FUNCTION private.trg_notify_stock_level()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_unit_txt text;
BEGIN
  IF NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.stock <= 0 AND COALESCE(OLD.stock, 0) > 0 THEN
    PERFORM private.push_notification(
      NEW.user_id, 'stock_out',
      'Agotado: ' || NEW.name,
      'Te quedaste sin existencias de este producto.',
      jsonb_build_object('product_id', NEW.id),
      '/almacen', 'critical', NULL,
      'stock_out:' || NEW.id || ':' || private.havana_day(),
      'warehouse.view'
    );
  ELSIF NEW.stock > 0
        AND COALESCE(NEW.min_stock, 0) > 0
        AND NEW.stock <= NEW.min_stock
        AND COALESCE(OLD.stock, 0) > NEW.min_stock THEN
    v_unit_txt := trim_scale(NEW.stock)::text;
    PERFORM private.push_notification(
      NEW.user_id, 'stock_low',
      'Stock bajo: ' || NEW.name,
      'Quedan ' || v_unit_txt || ' (mínimo ' || trim_scale(NEW.min_stock)::text || ').',
      jsonb_build_object('product_id', NEW.id),
      '/almacen', 'warning', NULL,
      'stock_low:' || NEW.id || ':' || private.havana_day(),
      'warehouse.view'
    );
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.trg_notify_stock_level() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_notify_stock_level ON public.products;
CREATE TRIGGER trg_notify_stock_level
  AFTER UPDATE OF stock ON public.products
  FOR EACH ROW
  WHEN (OLD.stock IS DISTINCT FROM NEW.stock)
  EXECUTE FUNCTION private.trg_notify_stock_level();

-- ── Actividad de otro miembro (nunca se le muestra a quien la hizo) ──

CREATE OR REPLACE FUNCTION private.trg_notify_member_transaction()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NOT NULL AND NEW.user_id IS NOT NULL AND v_uid <> NEW.user_id THEN
    PERFORM private.push_notification(
      NEW.user_id, 'member_finance_activity',
      private.actor_label(v_uid) || ' registró ' ||
        CASE WHEN NEW.type = 'income' THEN 'un ingreso' ELSE 'un gasto' END,
      trim(to_char(NEW.amount, 'FM999G999G999D00')) || ' ' || COALESCE(NEW.currency, '') ||
        CASE WHEN COALESCE(NEW.description, '') <> '' THEN ' · ' || left(NEW.description, 120) ELSE '' END,
      jsonb_build_object('transaction_id', NEW.id),
      '/finanzas',
      CASE WHEN NEW.type = 'income' THEN 'success' ELSE 'info' END,
      v_uid,
      'tx:' || NEW.id,
      'finanzas.view'
    );
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.trg_notify_member_transaction() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_notify_member_transaction ON public.transactions;
CREATE TRIGGER trg_notify_member_transaction
  AFTER INSERT ON public.transactions
  FOR EACH ROW
  EXECUTE FUNCTION private.trg_notify_member_transaction();

-- Movimientos de almacén: un aviso por miembro cada 10 min (una venta suelta 20 filas).
CREATE OR REPLACE FUNCTION private.trg_notify_member_movement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NOT NULL AND NEW.user_id IS NOT NULL AND v_uid <> NEW.user_id THEN
    PERFORM private.push_notification(
      NEW.user_id, 'member_stock_activity',
      private.actor_label(v_uid) || ' movió mercancía en el almacén',
      'Revisa el historial de movimientos del almacén.',
      '{}'::jsonb,
      '/almacen', 'info', v_uid,
      'mv:' || v_uid || ':' || floor(extract(epoch FROM now()) / 600)::bigint,
      'warehouse.view'
    );
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.trg_notify_member_movement() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_notify_member_movement ON public.movements;
CREATE TRIGGER trg_notify_member_movement
  AFTER INSERT ON public.movements
  FOR EACH ROW
  EXECUTE FUNCTION private.trg_notify_member_movement();

-- ── Equipo: invitado aceptó ──────────────────────────────────

CREATE OR REPLACE FUNCTION private.trg_notify_member_joined()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF NEW.status = 'active' AND OLD.status IS DISTINCT FROM 'active' THEN
    PERFORM private.push_notification(
      NEW.owner_id, 'member_joined',
      COALESCE(NULLIF(btrim(NEW.member_email), ''), 'Alguien') || ' se unió al equipo',
      'Aceptó tu invitación y ya tiene acceso al negocio.',
      jsonb_build_object('team_member_id', NEW.id),
      '/cuenta/equipo', 'success', NEW.member_id,
      'joined:' || NEW.id,
      'team.manage'
    );
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.trg_notify_member_joined() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_notify_member_joined ON public.team_members;
CREATE TRIGGER trg_notify_member_joined
  AFTER UPDATE OF status ON public.team_members
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION private.trg_notify_member_joined();

-- ── Plan: pago confirmado ────────────────────────────────────

CREATE OR REPLACE FUNCTION private.trg_notify_plan_payment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF NEW.status = 'paid' THEN
    PERFORM private.push_notification(
      NEW.business_id, 'plan_payment_confirmed',
      'Pago del plan confirmado',
      trim(to_char(NEW.amount, 'FM999G999G999D00')) || ' ' || COALESCE(NEW.currency_code, '') ||
        CASE WHEN NEW.period_end IS NOT NULL
          THEN ' · activo hasta el ' || to_char(NEW.period_end AT TIME ZONE 'America/Havana', 'DD/MM/YYYY')
          ELSE '' END,
      jsonb_build_object('payment_id', NEW.id),
      '/cuenta/plan', 'success', NULL,
      'payment:' || NEW.id,
      'config.view'
    );
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.trg_notify_plan_payment() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_notify_plan_payment ON public.payments;
CREATE TRIGGER trg_notify_plan_payment
  AFTER INSERT ON public.payments
  FOR EACH ROW
  EXECUTE FUNCTION private.trg_notify_plan_payment();

-- ── Admin: nuevo negocio y nueva solicitud (un aviso por admin de sistema) ──

CREATE OR REPLACE FUNCTION private.trg_notify_admin_new_business()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_admin uuid;
  v_email text;
BEGIN
  SELECT u.email INTO v_email FROM auth.users u WHERE u.id = NEW.user_id;
  FOR v_admin IN SELECT sa.user_id FROM public.system_admins sa LOOP
    PERFORM private.push_notification(
      v_admin, 'admin_new_business',
      'Nuevo negocio registrado',
      COALESCE(v_email, 'Usuario nuevo') || ' · plan ' || COALESCE(NEW.plan_id, 'free'),
      jsonb_build_object('user_id', NEW.user_id, 'plan_id', NEW.plan_id),
      '/admin/planes', 'success', NULL,
      'newbiz:' || NEW.user_id,
      NULL
    );
  END LOOP;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.trg_notify_admin_new_business() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_notify_admin_new_business ON public.subscriptions;
CREATE TRIGGER trg_notify_admin_new_business
  AFTER INSERT ON public.subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION private.trg_notify_admin_new_business();

CREATE OR REPLACE FUNCTION private.trg_notify_admin_payment_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_admin uuid;
  v_email text;
BEGIN
  IF NEW.status = 'pending' THEN
    SELECT u.email INTO v_email FROM auth.users u WHERE u.id = NEW.business_id;
    FOR v_admin IN SELECT sa.user_id FROM public.system_admins sa LOOP
      PERFORM private.push_notification(
        v_admin, 'admin_payment_request',
        'Nueva solicitud de plan',
        COALESCE(v_email, 'Un negocio') || ' pide pasar a ' || COALESCE(NEW.requested_plan_id, 'otro plan'),
        jsonb_build_object('request_id', NEW.id, 'business_id', NEW.business_id),
        '/admin/planes', 'warning', NULL,
        'planreq:' || NEW.id,
        NULL
      );
    END LOOP;
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.trg_notify_admin_payment_request() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_notify_admin_payment_request ON public.plan_change_requests;
CREATE TRIGGER trg_notify_admin_payment_request
  AFTER INSERT ON public.plan_change_requests
  FOR EACH ROW
  EXECUTE FUNCTION private.trg_notify_admin_payment_request();

-- ── Registro automático por cron → centro de notificaciones ──
-- auto_register_notifications se conserva (otras vistas la usan); un trigger la refleja aquí.

CREATE OR REPLACE FUNCTION private.trg_notify_auto_registered()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  PERFORM private.push_notification(
    NEW.user_id, 'recurring_auto_registered',
    'Registrado automáticamente: ' || COALESCE(NEW.description, 'pago recurrente'),
    trim(to_char(COALESCE(NEW.amount, 0), 'FM999G999G999D00')) || ' ' || COALESCE(NEW.currency, ''),
    jsonb_build_object('transaction_id', NEW.transaction_id, 'recurring_id', NEW.recurring_id),
    '/finanzas', 'success', NULL,
    'auto:' || NEW.id,
    'finanzas.view'
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.trg_notify_auto_registered() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_notify_auto_registered ON public.auto_register_notifications;
CREATE TRIGGER trg_notify_auto_registered
  AFTER INSERT ON public.auto_register_notifications
  FOR EACH ROW
  EXECUTE FUNCTION private.trg_notify_auto_registered();

-- Backfill: lo registrado por el cron que el titular aún no vio (no se pierde ningún aviso).
INSERT INTO public.notifications (
  business_id, type, title, body, data, action_url, severity, required_permission, dedupe_key, created_at
)
SELECT
  n.user_id, 'recurring_auto_registered',
  'Registrado automáticamente: ' || COALESCE(n.description, 'pago recurrente'),
  trim(to_char(COALESCE(n.amount, 0), 'FM999G999G999D00')) || ' ' || COALESCE(n.currency, ''),
  jsonb_build_object('transaction_id', n.transaction_id, 'recurring_id', n.recurring_id),
  '/finanzas', 'success', 'finanzas.view', 'auto:' || n.id, n.registered_at
FROM public.auto_register_notifications n
WHERE n.read = false
ON CONFLICT (business_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;

COMMIT;
