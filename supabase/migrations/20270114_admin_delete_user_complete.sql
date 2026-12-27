-- ============================================================================
-- FIX · Borrado permanente desde el panel de administrador (admin_delete_user)
-- REQUIERE 20270113_member_delete_author_fks.sql aplicada ANTES.
--
-- Problemas:
--  1) Borrar a un titular fallaba con 23503 en cuanto el negocio tenía datos de
--     tablas posteriores a la Fase 6 (cajas, transferencias, recurrentes, almacén,
--     comprobantes, informes…) o ventas con productos (se borraban los productos
--     antes que sus ventas). Con un período cerrado fallaba con P0010.
--  2) Al borrar a un MIEMBRO se eliminaban también sus registros de auditoría en el
--     negocio donde trabajaba, y se vaciaba su actor_id. CLAUDE.md §4.2: la
--     auditoría de un negocio nunca se borra por eliminar a una persona.
--
-- Ahora:
--  · Se borra TODO lo que es propiedad de la cuenta (hijos antes que padres).
--  · Auditoría: se elimina solo la del propio negocio borrado; la de OTROS negocios
--    se conserva íntegra, con user_id, actor_id y user_email.
--  · admin_preview_user_deletion cuenta lo mismo que se va a borrar.
--
-- Aplicarla no modifica ni borra ninguna fila. Idempotente.
-- ============================================================================

DO $guard$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint
             WHERE conname = 'audit_logs_user_id_fkey' AND conrelid = 'public.audit_logs'::regclass) THEN
    RAISE EXCEPTION 'Aplica primero 20270113_member_delete_author_fks.sql';
  END IF;
END;
$guard$;

-- 1) Previsualización ---------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_preview_user_deletion(p_target_user_id uuid)
RETURNS json
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_email text;
  v_counts json;
  v_total bigint;
BEGIN
  IF NOT public.is_system_admin() THEN
    RAISE EXCEPTION 'Solo un administrador del sistema' USING ERRCODE = 'P0001';
  END IF;
  IF p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'target_user_id requerido' USING ERRCODE = 'P0001';
  END IF;

  SELECT email INTO v_email FROM auth.users WHERE id = p_target_user_id;

  SELECT json_build_object(
    'transactions',            (SELECT count(*) FROM public.transactions WHERE user_id = p_target_user_id),
    'recurring_transactions',  (SELECT count(*) FROM public.recurring_transactions WHERE user_id = p_target_user_id),
    'accounts',                (SELECT count(*) FROM public.accounts WHERE user_id = p_target_user_id),
    'account_transfers',       (SELECT count(*) FROM public.account_transfers WHERE user_id = p_target_user_id),
    'products',                (SELECT count(*) FROM public.products WHERE user_id = p_target_user_id),
    'movements',               (SELECT count(*) FROM public.movements WHERE user_id = p_target_user_id),
    'warehouse_documents',     (SELECT count(*) FROM public.warehouse_documents WHERE user_id = p_target_user_id),
    'warehouses',              (SELECT count(*) FROM public.warehouses WHERE user_id = p_target_user_id),
    'catalog_orders',          (SELECT count(*) FROM public.catalog_orders WHERE business_id = p_target_user_id),
    'report_instances',        (SELECT count(*) FROM public.report_instances WHERE user_id = p_target_user_id),
    'inventory_areas',         (SELECT count(*) FROM public.inventory_areas WHERE user_id = p_target_user_id),
    'inventory_items',         (SELECT count(*) FROM public.inventory_items WHERE user_id = p_target_user_id),
    'inventory_area_fields',   (SELECT count(*) FROM public.inventory_area_fields WHERE user_id = p_target_user_id),
    'inventory_area_prefixes', (SELECT count(*) FROM public.inventory_area_prefixes WHERE user_id = p_target_user_id),
    'business_currencies',     (SELECT count(*) FROM public.business_currencies WHERE user_id = p_target_user_id),
    'business_balances',       (SELECT count(*) FROM public.business_balances WHERE user_id = p_target_user_id),
    'configuracion_balance',   (SELECT count(*) FROM public.configuracion_balance WHERE user_id = p_target_user_id),
    'business_settings',       (SELECT count(*) FROM public.business_settings WHERE user_id = p_target_user_id),
    'contacts',                (SELECT count(*) FROM public.contacts WHERE user_id = p_target_user_id),
    'exchange_rates',          (SELECT count(*) FROM public.exchange_rates WHERE user_id = p_target_user_id),
    'usage_metrics',           (SELECT count(*) FROM public.usage_metrics WHERE user_id = p_target_user_id),
    'payments',                (SELECT count(*) FROM public.payments WHERE business_id = p_target_user_id),
    'plan_change_requests',    (SELECT count(*) FROM public.plan_change_requests WHERE business_id = p_target_user_id),
    'roles',                   (SELECT count(*) FROM public.roles WHERE owner_id = p_target_user_id),
    'team_members_as_owner',   (SELECT count(*) FROM public.team_members WHERE owner_id = p_target_user_id),
    'team_members_as_member',  (SELECT count(*) FROM public.team_members WHERE member_id = p_target_user_id),
    'subscriptions',           (SELECT count(*) FROM public.subscriptions WHERE user_id = p_target_user_id),
    -- Solo la auditoría de su propio negocio: la de otros negocios se conserva.
    'audit_logs',              (SELECT count(*) FROM public.audit_logs
                                WHERE business_id = p_target_user_id
                                   OR (business_id IS NULL AND user_id = p_target_user_id)),
    'account_status',          (SELECT count(*) FROM public.account_status WHERE user_id = p_target_user_id)
  ) INTO v_counts;

  SELECT COALESCE(SUM(value::bigint), 0) INTO v_total FROM json_each_text(v_counts);

  RETURN json_build_object(
    'target_user_id', p_target_user_id,
    'email', v_email,
    'is_system_admin', EXISTS (SELECT 1 FROM public.system_admins WHERE user_id = p_target_user_id),
    'is_owner',  EXISTS (SELECT 1 FROM public.subscriptions WHERE user_id = p_target_user_id),
    'is_member', EXISTS (SELECT 1 FROM public.team_members WHERE member_id = p_target_user_id),
    'counts', v_counts,
    'total_rows', v_total
  );
END;
$$;

-- 2) Borrado permanente -------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_delete_user(p_target_user_id uuid)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_admin_email text;
  v_target_email text;
  v_preview json;
BEGIN
  IF NOT public.is_system_admin() THEN
    RAISE EXCEPTION 'Solo un administrador del sistema' USING ERRCODE = 'P0001';
  END IF;
  IF p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'target_user_id requerido' USING ERRCODE = 'P0001';
  END IF;
  IF p_target_user_id = auth.uid() THEN
    RAISE EXCEPTION 'No puedes eliminar tu propia cuenta' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.system_admins WHERE user_id = p_target_user_id) THEN
    RAISE EXCEPTION 'Desmarca al usuario como administrador del sistema antes de eliminarlo' USING ERRCODE = 'P0001';
  END IF;

  SELECT email INTO v_target_email FROM auth.users WHERE id = p_target_user_id;
  IF v_target_email IS NULL THEN
    RAISE EXCEPTION 'Usuario no encontrado' USING ERRCODE = 'P0001';
  END IF;
  v_admin_email := public.get_current_user_email();
  v_preview := public.admin_preview_user_deletion(p_target_user_id);

  -- Auditar ANTES de borrar, bajo el administrador (sobrevive al borrado).
  INSERT INTO public.audit_logs (business_id, actor_id, user_id, user_email, action, resource, details, area)
  VALUES (auth.uid(), auth.uid(), auth.uid(), v_admin_email,
          'Eliminar Usuario (permanente)', 'Cuenta',
          jsonb_build_object('target_user_id', p_target_user_id, 'target_email', v_target_email, 'impact', v_preview),
          'Usuarios');

  -- En todas estas tablas user_id/business_id/owner_id es el TITULAR del dato: lo que
  -- la persona hizo como miembro de otro negocio lleva el id de ese titular y no se toca.

  -- El cierre de período impediría borrar sus movimientos financieros.
  DELETE FROM public.period_locks            WHERE user_id = p_target_user_id;

  -- Almacén: tareas, movimientos y comprobantes (cascada líneas) antes que productos.
  DELETE FROM public.warehouse_tasks         WHERE user_id = p_target_user_id;
  DELETE FROM public.movements               WHERE user_id = p_target_user_id;
  DELETE FROM public.warehouse_documents     WHERE user_id = p_target_user_id;

  -- Finanzas: cascada account_payments y sale_items (estos bloquean a los productos).
  DELETE FROM public.transactions            WHERE user_id = p_target_user_id;
  DELETE FROM public.recurring_transactions  WHERE user_id = p_target_user_id;  -- cascada recurring_reminders
  DELETE FROM public.account_transfers       WHERE user_id = p_target_user_id;
  DELETE FROM public.accounts                WHERE user_id = p_target_user_id;
  DELETE FROM public.category_budgets        WHERE user_id = p_target_user_id;

  -- Productos: cascada stock_balances, stock_reservations y product_serials,
  -- que apuntan a los almacenes.
  DELETE FROM public.products                WHERE user_id = p_target_user_id;
  DELETE FROM public.warehouses              WHERE user_id = p_target_user_id;  -- cascada warehouse_locations
  DELETE FROM public.warehouse_reason_codes  WHERE user_id = p_target_user_id;
  DELETE FROM public.warehouse_doc_counters  WHERE user_id = p_target_user_id;

  -- Inventario: cascada inventory_item_movements e inventory_asset_events.
  DELETE FROM public.inventory_items         WHERE user_id = p_target_user_id;
  DELETE FROM public.inventory_area_fields   WHERE user_id = p_target_user_id;
  DELETE FROM public.inventory_area_prefixes WHERE user_id = p_target_user_id;
  DELETE FROM public.inventory_areas         WHERE user_id = p_target_user_id;

  -- Informes: cascada report_exports.
  DELETE FROM public.report_instances        WHERE user_id = p_target_user_id;
  DELETE FROM public.report_sequences        WHERE user_id = p_target_user_id;

  -- Negocio, plan y equipo.
  DELETE FROM public.contacts                WHERE user_id = p_target_user_id;
  DELETE FROM public.exchange_rates          WHERE user_id = p_target_user_id;
  DELETE FROM public.business_currencies     WHERE user_id = p_target_user_id;
  DELETE FROM public.business_balances       WHERE user_id = p_target_user_id;
  DELETE FROM public.configuracion_balance   WHERE user_id = p_target_user_id;
  DELETE FROM public.business_settings       WHERE user_id = p_target_user_id;
  DELETE FROM public.usage_metrics           WHERE user_id = p_target_user_id;
  DELETE FROM public.payments                WHERE business_id = p_target_user_id;
  DELETE FROM public.plan_change_requests    WHERE business_id = p_target_user_id;
  DELETE FROM public.team_members            WHERE owner_id = p_target_user_id OR member_id = p_target_user_id;
  DELETE FROM public.roles                   WHERE owner_id = p_target_user_id;
  DELETE FROM public.subscriptions           WHERE user_id = p_target_user_id;
  DELETE FROM public.account_status          WHERE user_id = p_target_user_id;

  -- Auditoría: al final (los triggers anotan los borrados de arriba) y SOLO la del
  -- negocio eliminado. La de otros negocios se conserva con su autor (CLAUDE.md §4.2).
  DELETE FROM public.audit_logs
  WHERE business_id = p_target_user_id
     OR (business_id IS NULL AND user_id = p_target_user_id);

  -- Referencias de administración en otros negocios (claves foráneas sin ON DELETE).
  UPDATE public.payments             SET recorded_by = NULL WHERE recorded_by = p_target_user_id;
  UPDATE public.plan_change_requests SET reviewed_by = NULL WHERE reviewed_by = p_target_user_id;
  UPDATE public.subscriptions        SET approved_by = NULL WHERE approved_by = p_target_user_id;
  UPDATE public.subscriptions        SET cancelled_by = NULL WHERE cancelled_by = p_target_user_id;
  UPDATE public.account_status       SET updated_by = NULL WHERE updated_by = p_target_user_id;

  -- La cuenta de acceso; en cascada, el resto (pedidos web, notificaciones, sesiones…).
  DELETE FROM auth.users WHERE id = p_target_user_id;

  RETURN json_build_object('deleted', true, 'target_user_id', p_target_user_id,
                           'email', v_target_email, 'impact', v_preview);
END;
$$;

NOTIFY pgrst, 'reload schema';

-- ============================================================================
-- ROLLBACK: re-aplicar las dos funciones de 20260620_pagos_f6_admin_team_delete_rpcs.sql.
-- ============================================================================
