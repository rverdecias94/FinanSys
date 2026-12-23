-- Enlaces de notificaciones → ruta + pestaña + ancla (#sección exacta).
-- Idempotente: CREATE OR REPLACE + backfill de filas ya guardadas.

BEGIN;

-- ── Tienda: pedido concreto ─────────────────────────────────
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
      '/sitio-web?tab=orders#pedido-' || NEW.id::text,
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
      '/sitio-web?tab=orders#pedido-' || NEW.id::text,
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

-- ── Almacén / tienda (elaborados): producto concreto ────────
CREATE OR REPLACE FUNCTION private.trg_notify_stock_level()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_unit_txt text;
  v_link     text;
BEGIN
  IF NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;

  v_link := CASE WHEN COALESCE(NEW.is_prepared, false)
                 THEN '/sitio-web?tab=products#producto-' || NEW.id::text
                 ELSE '/almacen?tab=products#producto-' || NEW.id::text
            END;

  IF NEW.stock <= 0 AND COALESCE(OLD.stock, 0) > 0 THEN
    PERFORM private.push_notification(
      NEW.user_id, 'stock_out',
      'Agotado: ' || NEW.name,
      CASE WHEN COALESCE(NEW.is_prepared, false)
           THEN 'Se acabó lo que habías preparado. Actualiza las existencias de hoy cuando tengas más.'
           ELSE 'Te quedaste sin existencias de este producto.' END,
      jsonb_build_object('product_id', NEW.id),
      v_link, 'critical', NULL,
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
      v_link, 'warning', NULL,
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

-- ── Finanzas / almacén / equipo / plan / admin ──────────────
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
      '/finanzas?vista=movimientos#movimiento-' || NEW.id::text,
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
      '/almacen?tab=movements#almacen-movimientos', 'info', v_uid,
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
      '/cuenta/equipo#equipo-miembros', 'success', NEW.member_id,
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
      '/cuenta/plan#plan-estado', 'success', NULL,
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
      '/admin/planes?tab=businesses#admin-negocios', 'success', NULL,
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
        '/admin/planes?tab=requests#admin-solicitudes', 'warning', NULL,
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
    '/finanzas?vista=movimientos#movimiento-' || NEW.transaction_id::text,
    'success', NULL,
    'auto:' || NEW.id,
    'finanzas.view'
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.trg_notify_auto_registered() FROM PUBLIC, anon, authenticated;

-- Backfill avisos guardados (sin borrar lecturas ni dedupe).
DO $backfill$
BEGIN
IF to_regclass('public.notifications') IS NOT NULL THEN
  UPDATE public.notifications n
     SET action_url = '/sitio-web?tab=orders#pedido-' || (n.data->>'order_id')
   WHERE n.type LIKE 'store_order%'
     AND n.data ? 'order_id'
     AND n.data->>'order_id' <> ''
     AND strpos(COALESCE(n.action_url, ''), '#pedido-') = 0;

  UPDATE public.notifications n
     SET action_url = CASE
       WHEN COALESCE(n.action_url, '') ~ '(sitio-web|tab=products|mi-tienda)'
         THEN '/sitio-web?tab=products#producto-' || (n.data->>'product_id')
       ELSE '/almacen?tab=products#producto-' || (n.data->>'product_id')
     END
   WHERE n.type IN ('stock_out', 'stock_low')
     AND n.data ? 'product_id'
     AND n.data->>'product_id' <> ''
     AND strpos(COALESCE(n.action_url, ''), '#producto-') = 0;

  UPDATE public.notifications n
     SET action_url = '/finanzas?vista=movimientos#movimiento-' || (n.data->>'transaction_id')
   WHERE n.type IN ('member_finance_activity', 'recurring_auto_registered')
     AND n.data ? 'transaction_id'
     AND n.data->>'transaction_id' <> ''
     AND strpos(COALESCE(n.action_url, ''), '#movimiento-') = 0;

  UPDATE public.notifications SET action_url = '/almacen?tab=movements#almacen-movimientos'
   WHERE type = 'member_stock_activity' AND action_url IN ('/almacen', '/almacen?tab=movements');

  UPDATE public.notifications SET action_url = '/cuenta/equipo#equipo-miembros'
   WHERE type = 'member_joined' AND action_url = '/cuenta/equipo';

  UPDATE public.notifications SET action_url = '/cuenta/plan#plan-estado'
   WHERE type IN ('plan_payment_confirmed', 'plan_cycle') AND action_url = '/cuenta/plan';

  UPDATE public.notifications SET action_url = '/admin/planes?tab=requests#admin-solicitudes'
   WHERE type = 'admin_payment_request' AND action_url = '/admin/planes';

  UPDATE public.notifications SET action_url = '/admin/planes?tab=businesses#admin-negocios'
   WHERE type = 'admin_new_business' AND action_url = '/admin/planes';

  UPDATE public.notifications SET action_url = '/cuenta/monedas#tipos-cambio'
   WHERE type = 'fx_rate_missing' AND action_url = '/cuenta/monedas';

  UPDATE public.notifications SET action_url = '/finanzas#repeticiones-finanzas'
   WHERE type = 'recurring_due' AND action_url = '/finanzas';
END IF;
END
$backfill$;

COMMIT;