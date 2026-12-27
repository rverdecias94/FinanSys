-- Prueba del borrado permanente del panel de administrador contra PRODUCCIÓN con ROLLBACK garantizado.
-- REQUIERE la migración 20270113 ya aplicada (si no, se detiene avisándolo).
-- Ejecutar COMPLETO en el editor SQL de Supabase. Siempre termina con RAISE EXCEPTION 'ROLLBACK_ADMIN: ...'
-- (cada línea dice OK o FALLA). Si falla antes, el mensaje es el error real.
-- Aplica la migración 20270114 con EXECUTE (también se revierte): sirve ANTES y DESPUÉS de aplicarla.
-- Usa solo cuentas inventadas (@prueba.invalid) creadas DENTRO de la transacción. Nada se guarda.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $t$
DECLARE
  A uuid := gen_random_uuid();  -- administrador del sistema
  T uuid := gen_random_uuid();  -- titular a eliminar
  O uuid := gen_random_uuid();  -- otro titular, con los mismos datos: no debe cambiar
  M uuid := gen_random_uuid();  -- miembro de O a eliminar
  x uuid; b record; log text := ''; det text; r json; pv json;
  n bigint; n2 bigint; antes bigint; err text; st text;
  p bigint; tx bigint; c1 bigint; c2 bigint; w bigint; d bigint; ar bigint; it bigint; ri bigint; rec bigint; loc bigint; pcr uuid; ord uuid;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
  SELECT v.id, 'authenticated', 'authenticated', v.mail, now(), now()
  FROM (VALUES (A,'admin@prueba.invalid'), (T,'titular@prueba.invalid'), (O,'otro@prueba.invalid'), (M,'miembro@prueba.invalid')) AS v(id, mail);
  INSERT INTO public.system_admins (user_id) VALUES (A);

  -- El mismo negocio completo para T y para O.
  FOREACH x IN ARRAY ARRAY[T, O] LOOP
    INSERT INTO public.subscriptions (user_id, plan_id, status, approved_by) VALUES (x,'ultra','active',A);
    INSERT INTO public.business_settings (user_id) VALUES (x);
    INSERT INTO public.business_currencies (user_id, currency_code, is_default) VALUES (x,'USD',true);
    INSERT INTO public.exchange_rates (user_id, currency_code, units_per_base) VALUES (x,'CUP',400);
    INSERT INTO public.contacts (user_id, name) VALUES (x,'TT contacto') RETURNING id INTO c1;
    INSERT INTO public.accounts (user_id, name, currency_code) VALUES (x,'TT caja 1','USD') RETURNING id INTO c1;
    INSERT INTO public.accounts (user_id, name, currency_code) VALUES (x,'TT caja 2','USD') RETURNING id INTO c2;
    INSERT INTO public.account_transfers (user_id, from_account_id, to_account_id, amount, currency_code) VALUES (x,c1,c2,1,'USD');
    INSERT INTO public.recurring_transactions (user_id, type, amount, currency, category, description, frequency, next_run, account_id)
      VALUES (x,'expense',1,'USD','TT','TT','monthly',current_date + 30,c1) RETURNING id INTO rec;
    INSERT INTO public.recurring_reminders (user_id, recurring_id, due_date) VALUES (x,rec,current_date);
    INSERT INTO public.category_budgets (user_id, category, currency_code, month, amount) VALUES (x,'TT','USD',date_trunc('month',current_date)::date,1);
    INSERT INTO public.products (user_id, name, category, stock) VALUES (x,'TT producto','General',5) RETURNING id INTO p;
    INSERT INTO public.transactions (user_id, date, amount, currency, category, type, status, paid_amount, account_id)
      VALUES (x, now() - interval '40 days', 10,'USD','Ventas','income','paid',10,c1) RETURNING id INTO tx;
    INSERT INTO public.sale_items (user_id, transaction_id, product_id, qty, unit_price) VALUES (x,tx,p,1,10);
    INSERT INTO public.account_payments (user_id, transaction_id, amount) VALUES (x,tx,1);
    INSERT INTO public.warehouses (user_id, name) VALUES (x,'TT almacén') RETURNING id INTO w;
    INSERT INTO public.warehouse_locations (user_id, warehouse_id, code) VALUES (x,w,'TT') RETURNING id INTO loc;
    INSERT INTO public.warehouse_reason_codes (user_id, code, label) VALUES (x,'tt','TT');
    INSERT INTO public.warehouse_doc_counters (user_id) VALUES (x) ON CONFLICT DO NOTHING;
    INSERT INTO public.warehouse_documents (user_id, doc_type, doc_number, status, created_by) VALUES (x,'receipt','TT-1','posted',x) RETURNING id INTO d;
    INSERT INTO public.warehouse_document_lines (document_id, product_id, qty, warehouse_id, location_id) VALUES (d,p,1,w,loc);
    INSERT INTO public.movements (user_id, product_id, qty, type, document_id, transaction_id, warehouse_id, location_id) VALUES (x,p,1,'in',d,tx,w,loc);
    INSERT INTO public.stock_balances (user_id, product_id, warehouse_id, location_id, qty) VALUES (x,p,w,loc,1);
    INSERT INTO public.product_serials (user_id, product_id, serial_number, warehouse_id, location_id) VALUES (x,p,'TT',w,loc);
    INSERT INTO public.stock_reservations (user_id, product_id, qty) VALUES (x,p,1);
    INSERT INTO public.warehouse_tasks (user_id, task_type, product_id, document_id, from_location_id) VALUES (x,'count',p,d,loc);
    INSERT INTO public.inventory_areas (user_id, name, slug) VALUES (x,'TT','tt') RETURNING id INTO ar;
    INSERT INTO public.inventory_area_fields (user_id, area_id, name, label, type) VALUES (x,ar,'tt','TT','text');
    INSERT INTO public.inventory_items (user_id, area_id, "values") VALUES (x,ar,'{}') RETURNING id INTO it;
    INSERT INTO public.inventory_item_movements (user_id, item_id, qty_delta, reason) VALUES (x,it,1,'TT');
    INSERT INTO public.inventory_asset_events (user_id, item_id, event_type) VALUES (x,it,'intake');
    INSERT INTO public.report_instances (user_id, public_id, report_type, title, status, document, content_hash)
      VALUES (x,'TT-' || x,'audit','TT','issued','{}','h') RETURNING id INTO ri;
    INSERT INTO public.report_exports (user_id, instance_id, format, export_code, content_hash) VALUES (x,ri,'pdf','TT-' || x,'h');
    INSERT INTO public.report_sequences (user_id, report_type, year) VALUES (x,'audit',2026);
    INSERT INTO public.catalog_orders (business_id, customer_name, customer_contact) VALUES (x,'TT','TT') RETURNING id INTO ord;
    INSERT INTO public.catalog_order_items (order_id, product_id, product_name, category, quantity, unit_price, currency, stock_unit)
      VALUES (ord,p,'TT','General',1,1,'USD','unit');
    INSERT INTO public.plan_change_requests (business_id, requested_by, requested_plan_id, status) VALUES (x,x,'ultra','approved') RETURNING id INTO pcr;
    INSERT INTO public.payments (business_id, amount, request_id, recorded_by) VALUES (x,1,pcr,A);
    INSERT INTO public.audit_logs (business_id, actor_id, user_id, user_email, action, resource) VALUES (x,x,x,'TT','Crear','TT propio');
    -- Período cerrado: antes impedía borrar los movimientos.
    INSERT INTO public.period_locks (user_id, closed_through) VALUES (x, current_date - 10);
  END LOOP;

  -- M trabaja para O.
  INSERT INTO public.team_members (owner_id, member_email, member_id, status) VALUES (O,'miembro@prueba.invalid',M,'active');
  INSERT INTO public.audit_logs (business_id, actor_id, user_id, user_email, action, resource) VALUES (O,M,M,'miembro@prueba.invalid','Crear','TT de miembro');
  INSERT INTO public.warehouse_documents (user_id, doc_type, doc_number, status, created_by) VALUES (O,'count','TT-2','posted',M);

  -- ---------- 0. Solo un administrador del sistema ----------
  PERFORM set_config('request.jwt.claim.sub', O::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub',O,'role','authenticated','email','otro@prueba.invalid')::text, true);
  BEGIN PERFORM public.admin_delete_user(T); err := 'sin error'; EXCEPTION WHEN OTHERS THEN err := SQLERRM; END;
  log := log || CASE WHEN err = 'Solo un administrador del sistema' THEN 'OK   ' ELSE 'FALLA ' END || '0 un titular no puede usarla: ' || err || E'\n';

  PERFORM set_config('request.jwt.claim.sub', A::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub',A,'role','authenticated','email','admin@prueba.invalid')::text, true);

  -- ---------- 1. El fallo, antes de la migración ----------
  IF pg_get_functiondef('public.admin_delete_user(uuid)'::regprocedure) LIKE '%period_locks%' THEN
    log := log || 'OK   1 la migración ya estaba aplicada (no se reproduce el fallo)' || E'\n';
  ELSE
    BEGIN PERFORM public.admin_delete_user(T); st := 'sin error'; err := ''; EXCEPTION WHEN OTHERS THEN st := SQLSTATE; err := SQLERRM; END;
    log := log || CASE WHEN st <> 'sin error' THEN 'OK   ' ELSE 'FALLA ' END || '1 sin la migración el borrado falla: ' || st || ' ' || err || E'\n';
  END IF;

  -- ---------- Migración 20270114 (dos veces: idempotente) ----------
  FOR n IN 1..2 LOOP
    EXECUTE $mig$
DO $guard$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint
             WHERE conname = 'audit_logs_user_id_fkey' AND conrelid = 'public.audit_logs'::regclass) THEN
    RAISE EXCEPTION 'Aplica primero 20270113_member_delete_author_fks.sql';
  END IF;
END;
$guard$;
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
$mig$;
  END LOOP;
  log := log || 'OK   2 la migración se aplica dos veces sin error' || E'\n';

  -- ---------- 3. Titular con negocio completo y período cerrado ----------
  SELECT count(*) INTO antes FROM public.audit_logs WHERE business_id = O;
  pv := public.admin_preview_user_deletion(T);
  SELECT count(*) INTO n FROM public.audit_logs WHERE business_id = T;
  log := log || CASE WHEN (pv->'counts'->>'accounts')::int = 2 AND (pv->'counts'->>'catalog_orders')::int = 1 AND (pv->'counts'->>'audit_logs')::int = n
      THEN 'OK   ' ELSE 'FALLA ' END || '3a el recuento incluye cajas y pedidos: total=' || (pv->>'total_rows') || E'\n';

  BEGIN r := public.admin_delete_user(T); err := 'sin error'; EXCEPTION WHEN OTHERS THEN err := SQLSTATE || ' ' || SQLERRM; END;
  -- Ninguna fila suya en NINGUNA tabla de public (columnas de propiedad).
  n := 0; det := '';
  FOR b IN SELECT c.table_name, c.column_name FROM information_schema.columns c JOIN information_schema.tables tt USING (table_schema, table_name)
           WHERE c.table_schema = 'public' AND tt.table_type = 'BASE TABLE' AND c.data_type = 'uuid'
             AND c.column_name IN ('user_id','business_id','owner_id','member_id') LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE %I = $1', b.table_name, b.column_name) INTO n2 USING T;
    IF n2 > 0 THEN n := n + n2; det := det || ' ' || b.table_name || '.' || b.column_name; END IF;
  END LOOP;
  SELECT count(*) INTO n2 FROM auth.users WHERE id = T;
  log := log || CASE WHEN err = 'sin error' AND n = 0 AND n2 = 0 THEN 'OK   ' ELSE 'FALLA ' END
      || '3b titular eliminado: ' || err || ', cuenta=' || n2 || ', filas huérfanas=' || n || det || E'\n';

  SELECT count(*) INTO n FROM public.audit_logs WHERE business_id = A AND action = 'Eliminar Usuario (permanente)' AND details->>'target_email' = 'titular@prueba.invalid';
  log := log || CASE WHEN n = 1 THEN 'OK   ' ELSE 'FALLA ' END || '3c queda constancia en la auditoría del administrador' || E'\n';

  -- ---------- 4. El otro negocio no cambia ----------
  SELECT (SELECT count(*) FROM public.accounts WHERE user_id = O) + (SELECT count(*) FROM public.transactions WHERE user_id = O)
       + (SELECT count(*) FROM public.sale_items WHERE user_id = O) + (SELECT count(*) FROM public.products WHERE user_id = O)
       + (SELECT count(*) FROM public.warehouse_documents WHERE user_id = O) + (SELECT count(*) FROM public.warehouses WHERE user_id = O)
       + (SELECT count(*) FROM public.catalog_orders WHERE business_id = O) + (SELECT count(*) FROM public.payments WHERE business_id = O AND recorded_by = A)
       + (SELECT count(*) FROM public.period_locks WHERE user_id = O) INTO n;
  SELECT count(*) INTO n2 FROM public.audit_logs WHERE business_id = O;
  log := log || CASE WHEN n = 11 AND n2 = antes THEN 'OK   ' ELSE 'FALLA ' END
      || '4 el otro negocio sigue igual: ' || n || ' de 11, auditoría ' || n2 || ' de ' || antes || E'\n';

  -- ---------- 5. Miembro: su auditoría en el negocio se conserva ----------
  BEGIN r := public.admin_delete_user(M); err := 'sin error'; EXCEPTION WHEN OTHERS THEN err := SQLSTATE || ' ' || SQLERRM; END;
  SELECT count(*) INTO n FROM public.audit_logs WHERE business_id = O AND user_id = M AND actor_id = M AND user_email = 'miembro@prueba.invalid';
  SELECT (SELECT count(*) FROM auth.users WHERE id = M) + (SELECT count(*) FROM public.team_members WHERE member_id = M) INTO n2;
  log := log || CASE WHEN err = 'sin error' AND n = 1 AND n2 = 0 THEN 'OK   ' ELSE 'FALLA ' END
      || '5 miembro eliminado: ' || err || ', auditoría conservada con su autor=' || n || ', cuenta y membresía=' || n2 || E'\n';

  -- ---------- 6. Protecciones ----------
  BEGIN PERFORM public.admin_delete_user(A); err := 'sin error'; EXCEPTION WHEN OTHERS THEN err := SQLERRM; END;
  log := log || CASE WHEN err = 'No puedes eliminar tu propia cuenta' THEN 'OK   ' ELSE 'FALLA ' END || '6a no puede eliminarse a sí mismo' || E'\n';
  log := log || CASE WHEN has_function_privilege('authenticated','public.admin_delete_user(uuid)','EXECUTE')
        AND NOT has_function_privilege('anon','public.admin_delete_user(uuid)','EXECUTE')
        AND NOT has_function_privilege('anon','public.admin_preview_user_deletion(uuid)','EXECUTE') THEN 'OK   ' ELSE 'FALLA ' END
      || '6b sin sesión no se puede ejecutar' || E'\n';

  RAISE EXCEPTION 'ROLLBACK_ADMIN: %', E'\n' || log;
END;
$t$;

ROLLBACK;
