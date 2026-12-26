-- Prueba «eliminar a un miembro del equipo» contra PRODUCCIÓN con ROLLBACK garantizado (no persiste nada).
-- Ejecutar COMPLETO en el editor SQL de Supabase. Siempre termina con RAISE EXCEPTION 'ROLLBACK_MIEMBRO: ...'
-- (resumen de casos; cada línea dice OK o FALLA). Si falla antes, el mensaje es el error real.
-- Aplica la migración 20270113 con EXECUTE (el DDL también se revierte), así que sirve ANTES y DESPUÉS de
-- aplicarla. Crea DENTRO de la transacción un titular, un administrador y varios miembros inventados
-- (correos @prueba.invalid): no usa ni toca ninguna cuenta real. Nada se guarda.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $t$
DECLARE
  O  uuid := gen_random_uuid();  -- titular
  O2 uuid := gen_random_uuid();  -- otro titular
  A  uuid := gen_random_uuid();  -- administrador del sistema
  M1 uuid := gen_random_uuid();  -- miembro puro que trabajó en el negocio
  M2 uuid := gen_random_uuid();  -- cuenta independiente (producto propio)
  M3 uuid := gen_random_uuid();  -- cuenta independiente (activa en otro negocio)
  M4 uuid := gen_random_uuid();  -- miembro puro que elimina el administrador
  M5 uuid := gen_random_uuid();  -- miembro puro con restos de un negocio propio (sin productos ni ventas)
  tm1 uuid; tm2 uuid; tm3 uuid; tm5 uuid; tm6 uuid;
  log text := '';
  r json; n int; n2 int; err text; code text; ya boolean;
  p bigint; c1 bigint; c2 bigint; ar bigint; it bigint; ri bigint; x uuid;
BEGIN
  -- ---------- Datos inventados ----------
  INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
  SELECT v.id, 'authenticated', 'authenticated', v.mail, now(), now()
  FROM (VALUES (O,'titular@prueba.invalid'), (O2,'titular2@prueba.invalid'), (A,'admin@prueba.invalid'),
               (M1,'puro@prueba.invalid'), (M2,'indep@prueba.invalid'), (M3,'multi@prueba.invalid'),
               (M4,'puro2@prueba.invalid'), (M5,'restos@prueba.invalid')) AS v(id, mail);
  INSERT INTO public.subscriptions (user_id, plan_id, status) VALUES (O,'ultra','active'), (O2,'ultra','active');
  -- Suscripción free residual: NO convierte al miembro en independiente (CLAUDE.md §4.2).
  INSERT INTO public.subscriptions (user_id, plan_id, status) VALUES (M1,'free','active');
  INSERT INTO public.system_admins (user_id) VALUES (A);

  INSERT INTO public.team_members (owner_id, member_email, member_id, status) VALUES (O,'puro@prueba.invalid',M1,'active')  RETURNING id INTO tm1;
  INSERT INTO public.team_members (owner_id, member_email, member_id, status) VALUES (O,'indep@prueba.invalid',M2,'active') RETURNING id INTO tm2;
  INSERT INTO public.team_members (owner_id, member_email, member_id, status) VALUES (O,'multi@prueba.invalid',M3,'active') RETURNING id INTO tm3;
  INSERT INTO public.team_members (owner_id, member_email, member_id, status) VALUES (O2,'multi@prueba.invalid',M3,'active');
  INSERT INTO public.team_members (owner_id, member_email, member_id, status) VALUES (O,'puro2@prueba.invalid',M4,'active');
  INSERT INTO public.team_members (owner_id, member_email, status) VALUES (O,'pendiente@prueba.invalid','pending') RETURNING id INTO tm5;

  -- Trabajo de M1 y M4 en el negocio de O: el dueño del dato es O; el miembro solo figura como autor.
  INSERT INTO public.products (user_id, name, category, stock) VALUES (O,'TT producto','General',5) RETURNING id INTO p;
  INSERT INTO public.inventory_areas (user_id, name, slug) VALUES (O,'TT área','tt-area') RETURNING id INTO ar;
  INSERT INTO public.inventory_items (user_id, area_id, "values") VALUES (O, ar, '{}') RETURNING id INTO it;
  FOREACH x IN ARRAY ARRAY[M1, M4] LOOP
    INSERT INTO public.audit_logs (business_id, actor_id, user_id, user_email, action, resource, area)
      VALUES (O, x, x, 'autor-' || x, 'Crear', 'TT trabajo previo', 'Almacén');
    INSERT INTO public.warehouse_documents (user_id, doc_type, doc_number, status, created_by, approved_by)
      VALUES (O, 'receipt', 'TT-' || x, 'posted', x, x);
    INSERT INTO public.stock_reservations (user_id, product_id, qty, created_by) VALUES (O, p, 1, x);
    INSERT INTO public.warehouse_tasks (user_id, task_type, assigned_to) VALUES (O, 'count', x);
    INSERT INTO public.inventory_item_movements (user_id, item_id, qty_delta, reason, created_by) VALUES (O, it, 1, 'TT', x);
    INSERT INTO public.inventory_asset_events (user_id, item_id, event_type, created_by) VALUES (O, it, 'intake', x);
    INSERT INTO public.report_instances (user_id, public_id, report_type, title, status, document, content_hash, issued_by, created_by)
      VALUES (O, 'TT-' || x, 'audit', 'TT informe', 'issued', '{}', 'h', x, x) RETURNING id INTO ri;
    INSERT INTO public.report_exports (user_id, instance_id, format, export_code, content_hash, generated_by)
      VALUES (O, ri, 'pdf', 'TT-' || x, 'h', x);
  END LOOP;
  -- Restos propios de M5 (dueño = M5) y la caja/almacén del titular, que deben sobrevivir.
  INSERT INTO public.team_members (owner_id, member_email, member_id, status) VALUES (O,'restos@prueba.invalid',M5,'active') RETURNING id INTO tm6;
  FOREACH x IN ARRAY ARRAY[M5, O] LOOP
    INSERT INTO public.accounts (user_id, name, currency_code, opening_balance) VALUES (x,'TT caja 1','USD',10) RETURNING id INTO c1;
    INSERT INTO public.accounts (user_id, name, currency_code) VALUES (x,'TT caja 2','USD') RETURNING id INTO c2;
    INSERT INTO public.account_transfers (user_id, from_account_id, to_account_id, amount, currency_code, created_by) VALUES (x,c1,c2,1,'USD',x);
    INSERT INTO public.recurring_transactions (user_id, type, amount, currency, category, description, frequency, next_run, account_id)
      VALUES (x,'expense',1,'USD','TT','TT recurrente','monthly',current_date + 30,c1);
    INSERT INTO public.warehouses (user_id, name) VALUES (x,'TT almacén') RETURNING id INTO c1;
    INSERT INTO public.warehouse_locations (user_id, warehouse_id, code) VALUES (x,c1,'TT');
    INSERT INTO public.warehouse_reason_codes (user_id, code, label) VALUES (x,'tt','TT');
    INSERT INTO public.warehouse_documents (user_id, doc_type, doc_number, created_by) VALUES (x,'count','TT-propio',x);
  END LOOP;
  INSERT INTO public.products (user_id, name, category) VALUES (M2,'TT producto propio','General');

  -- Sesión del titular
  PERFORM set_config('request.jwt.claim.sub', O::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', O, 'role','authenticated','email','titular@prueba.invalid')::text, true);

  -- ---------- 0. El fallo, antes de la migración ----------
  ya := NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'audit_logs_user_id_fkey' AND conrelid = 'public.audit_logs'::regclass);
  IF ya THEN
    log := log || 'OK   0 la migración ya estaba aplicada (no se reproduce el fallo)' || E'\n';
  ELSE
    BEGIN
      PERFORM public.owner_delete_team_member(tm1); code := 'sin error'; err := '';
    EXCEPTION WHEN OTHERS THEN code := SQLSTATE; err := SQLERRM; END;
    log := log || CASE WHEN code = '23503' THEN 'OK   ' ELSE 'FALLA ' END || '0 sin la migración el borrado falla: ' || code || ' ' || err || E'\n';
  END IF;

  -- ---------- Migración 20270113 (dos veces: idempotente) ----------
  FOR n IN 1..2 LOOP
    EXECUTE $mig$
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.audit_logs                DROP CONSTRAINT IF EXISTS audit_logs_user_id_fkey;
ALTER TABLE public.warehouse_documents       DROP CONSTRAINT IF EXISTS warehouse_documents_created_by_fkey;
ALTER TABLE public.warehouse_documents       DROP CONSTRAINT IF EXISTS warehouse_documents_approved_by_fkey;
ALTER TABLE public.stock_reservations        DROP CONSTRAINT IF EXISTS stock_reservations_created_by_fkey;
ALTER TABLE public.warehouse_tasks           DROP CONSTRAINT IF EXISTS warehouse_tasks_assigned_to_fkey;
ALTER TABLE public.inventory_item_movements  DROP CONSTRAINT IF EXISTS inventory_item_movements_created_by_fkey;
ALTER TABLE public.inventory_asset_events    DROP CONSTRAINT IF EXISTS inventory_asset_events_created_by_fkey;
ALTER TABLE public.report_instances          DROP CONSTRAINT IF EXISTS report_instances_created_by_fkey;
ALTER TABLE public.report_instances          DROP CONSTRAINT IF EXISTS report_instances_issued_by_fkey;
ALTER TABLE public.report_exports            DROP CONSTRAINT IF EXISTS report_exports_generated_by_fkey;
COMMENT ON COLUMN public.audit_logs.user_id IS
  'Usuario al que se refiere el registro. SIN clave foránea a propósito: debe sobrevivir al borrado de la cuenta (CLAUDE.md §4.2).';
CREATE OR REPLACE FUNCTION public.owner_delete_team_member(p_member_id uuid)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_owner_id       uuid;
  v_member_id      uuid;
  v_member_email   text;
  v_owner_email    text;
  v_is_independent boolean;
BEGIN
  -- 1) Autenticación
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = 'P0001';
  END IF;
  IF p_member_id IS NULL THEN
    RAISE EXCEPTION 'p_member_id requerido' USING ERRCODE = 'P0001';
  END IF;
  -- 2) Cargar la fila de membresía
  SELECT tm.owner_id, tm.member_id, tm.member_email
    INTO v_owner_id, v_member_id, v_member_email
  FROM public.team_members tm
  WHERE tm.id = p_member_id;
  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'Miembro no encontrado' USING ERRCODE = 'P0001';
  END IF;
  -- 3) Gate de owner del negocio (cubre multi-negocio)
  IF v_owner_id <> auth.uid() THEN
    RAISE EXCEPTION 'Solo el propietario del negocio puede eliminar a este miembro' USING ERRCODE = 'P0001';
  END IF;
  -- 4) No eliminar a un administrador del sistema
  IF v_member_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.system_admins WHERE user_id = v_member_id
  ) THEN
    RAISE EXCEPTION 'No puedes eliminar a un administrador del sistema' USING ERRCODE = 'P0001';
  END IF;
  -- 5) No auto-eliminarse
  IF v_member_id = auth.uid() THEN
    RAISE EXCEPTION 'No puedes eliminarte a ti mismo' USING ERRCODE = 'P0001';
  END IF;
  v_owner_email := public.get_current_user_email();
  -- ----- Caso A: invitación pendiente sin cuenta vinculada -----
  IF v_member_id IS NULL THEN
    INSERT INTO public.audit_logs (business_id, actor_id, user_id, user_email, action, resource, details, area)
    VALUES (auth.uid(), auth.uid(), auth.uid(), v_owner_email,
            'Eliminar Miembro', 'Miembro: ' || COALESCE(v_member_email, '(sin email)'),
            jsonb_build_object('member_email', v_member_email, 'member_id', NULL, 'deleted_auth', false),
            'Equipo');
    DELETE FROM public.team_members WHERE id = p_member_id;
    RETURN json_build_object('removed_membership', true, 'deleted_auth', false,
                             'reason', 'pending_invite', 'member_email', v_member_email);
  END IF;
  -- 6) GUARDA MULTI-NEGOCIO: ¿es una cuenta independiente que NO debemos destruir?
  --    "Independiente" = tiene CONTENIDO REAL propio, posee su propio equipo, o
  --    es miembro activo de OTRO negocio. Una suscripción free RESIDUAL (sin
  --    contenido) NO cuenta: era el residuo de la regresión y hacía que los
  --    miembros "puros" no se eliminaran (volvían a entrar como titular free).
  v_is_independent := (
       EXISTS (SELECT 1 FROM public.transactions   WHERE user_id  = v_member_id)
    OR EXISTS (SELECT 1 FROM public.products       WHERE user_id  = v_member_id)
    OR EXISTS (SELECT 1 FROM public.movements      WHERE user_id  = v_member_id)
    OR EXISTS (SELECT 1 FROM public.team_members   WHERE owner_id = v_member_id)
    OR EXISTS (SELECT 1 FROM public.team_members
               WHERE member_id = v_member_id AND owner_id <> v_owner_id AND status = 'active')
  );
  IF v_is_independent THEN
    -- Solo desligar del negocio actual; conservar la cuenta auth.
    INSERT INTO public.audit_logs (business_id, actor_id, user_id, user_email, action, resource, details, area)
    VALUES (auth.uid(), auth.uid(), v_member_id, v_owner_email,
            'Eliminar Miembro', 'Miembro: ' || COALESCE(v_member_email, '(sin email)'),
            jsonb_build_object('member_email', v_member_email, 'member_id', v_member_id, 'deleted_auth', false),
            'Equipo');
    DELETE FROM public.team_members WHERE id = p_member_id;
    RETURN json_build_object('removed_membership', true, 'deleted_auth', false,
                             'reason', 'independent_account', 'member_email', v_member_email);
  END IF;
  -- ----- Caso B: miembro "puro" -> eliminar la cuenta por completo -----
  -- Auditar ANTES de borrar, bajo el OWNER (sobrevive al borrado).
  INSERT INTO public.audit_logs (business_id, actor_id, user_id, user_email, action, resource, details, area)
  VALUES (auth.uid(), auth.uid(), v_member_id, v_owner_email,
          'Eliminar Miembro (cuenta)', 'Miembro: ' || COALESCE(v_member_email, '(sin email)'),
          jsonb_build_object('member_email', v_member_email, 'member_id', v_member_id, 'deleted_auth', true),
          'Equipo');
  -- Limpieza del "cascarón" del miembro (incluye la suscripción free residual).
  -- NO se tocan los audit_logs (se conservan por decisión).
  DELETE FROM public.movements               WHERE user_id = v_member_id;
  DELETE FROM public.inventory_items         WHERE user_id = v_member_id;
  DELETE FROM public.inventory_area_fields   WHERE user_id = v_member_id;
  DELETE FROM public.inventory_area_prefixes WHERE user_id = v_member_id;
  DELETE FROM public.inventory_areas         WHERE user_id = v_member_id;
  DELETE FROM public.products                WHERE user_id = v_member_id;
  DELETE FROM public.transactions            WHERE user_id = v_member_id;
  DELETE FROM public.contacts                WHERE user_id = v_member_id;
  DELETE FROM public.exchange_rates          WHERE user_id = v_member_id;
  DELETE FROM public.business_currencies     WHERE user_id = v_member_id;
  DELETE FROM public.business_balances       WHERE user_id = v_member_id;
  DELETE FROM public.configuracion_balance   WHERE user_id = v_member_id;
  DELETE FROM public.business_settings       WHERE user_id = v_member_id;
  DELETE FROM public.usage_metrics           WHERE user_id = v_member_id;
  DELETE FROM public.subscriptions           WHERE user_id = v_member_id;
  -- Todas sus membresías (en este negocio; la guarda excluyó otras activas).
  DELETE FROM public.team_members            WHERE member_id = v_member_id;
  DELETE FROM public.roles                   WHERE owner_id = v_member_id;  -- cascada role_permissions
  DELETE FROM public.account_status          WHERE user_id = v_member_id;
  -- Restos del negocio propio que el miembro pudo abrir antes de entrar al equipo
  -- (sin productos, ventas ni movimientos: la guarda de arriba lo excluye). Decisión
  -- de Roberto (2026-12-26): se borran con la cuenta. En estas tablas `user_id` es
  -- SIEMPRE el titular del dato; el trabajo del miembro en este negocio lleva el
  -- user_id del titular y no se toca. Hijos antes que padres.
  DELETE FROM public.recurring_transactions  WHERE user_id = v_member_id;  -- cascada recurring_reminders
  DELETE FROM public.account_transfers       WHERE user_id = v_member_id;
  DELETE FROM public.accounts                WHERE user_id = v_member_id;
  DELETE FROM public.category_budgets        WHERE user_id = v_member_id;
  DELETE FROM public.report_instances        WHERE user_id = v_member_id;  -- cascada report_exports
  DELETE FROM public.report_sequences        WHERE user_id = v_member_id;
  DELETE FROM public.warehouse_tasks         WHERE user_id = v_member_id;
  DELETE FROM public.warehouse_documents     WHERE user_id = v_member_id;  -- cascada líneas
  DELETE FROM public.warehouses              WHERE user_id = v_member_id;  -- cascada warehouse_locations
  DELETE FROM public.warehouse_reason_codes  WHERE user_id = v_member_id;
  DELETE FROM public.warehouse_doc_counters  WHERE user_id = v_member_id;
  -- Anular referencias "by/actor" en otros registros (FKs NO ACTION / sin FK)
  -- para no dejar punteros colgando. audit_logs.user_id/user_email se CONSERVAN.
  UPDATE public.account_status SET updated_by = NULL WHERE updated_by = v_member_id;
  -- Finalmente, la cuenta de acceso (cascada de auth.identities/sessions/etc.).
  DELETE FROM auth.users WHERE id = v_member_id;
  RETURN json_build_object('removed_membership', true, 'deleted_auth', true,
                           'member_email', v_member_email, 'member_id', v_member_id);
END;
$$;
NOTIFY pgrst, 'reload schema';
$mig$;
  END LOOP;
  log := log || 'OK   1 la migración se aplica dos veces sin error' || E'\n';

  -- ---------- 2. Solo el titular del negocio puede eliminar ----------
  PERFORM set_config('request.jwt.claim.sub', O2::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', O2, 'role','authenticated','email','titular2@prueba.invalid')::text, true);
  BEGIN PERFORM public.owner_delete_team_member(tm1); err := 'sin error';
  EXCEPTION WHEN OTHERS THEN err := SQLERRM; END;
  log := log || CASE WHEN err ILIKE 'Solo el propietario%' THEN 'OK   ' ELSE 'FALLA ' END || '2 otro titular no puede: ' || err || E'\n';
  PERFORM set_config('request.jwt.claim.sub', O::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', O, 'role','authenticated','email','titular@prueba.invalid')::text, true);

  -- ---------- 3. Miembro puro que trabajó en el negocio ----------
  r := public.owner_delete_team_member(tm1);
  SELECT count(*) INTO n  FROM auth.users WHERE id = M1;
  SELECT count(*) INTO n2 FROM public.team_members WHERE id = tm1;
  log := log || CASE WHEN (r->>'deleted_auth')::boolean AND n = 0 AND n2 = 0 THEN 'OK   ' ELSE 'FALLA ' END
      || '3a cuenta eliminada: en auth.users=' || n || ' membresías=' || n2 || E'\n';

  SELECT count(*) FILTER (WHERE resource = 'TT trabajo previo' AND user_email = 'autor-' || M1 AND actor_id = M1),
         count(*) FILTER (WHERE action = 'Eliminar Miembro (cuenta)' AND user_email = 'titular@prueba.invalid'
                            AND details->>'member_email' = 'puro@prueba.invalid')
    INTO n, n2 FROM public.audit_logs WHERE business_id = O AND user_id = M1;
  log := log || CASE WHEN n = 1 AND n2 = 1 THEN 'OK   ' ELSE 'FALLA ' END
      || '3b auditoría conservada con user_id y user_email: previa=' || n || ' de la baja=' || n2 || E'\n';

  SELECT (SELECT count(*) FROM public.warehouse_documents      WHERE user_id = O AND created_by = M1 AND approved_by = M1)
       + (SELECT count(*) FROM public.stock_reservations       WHERE user_id = O AND created_by = M1)
       + (SELECT count(*) FROM public.warehouse_tasks          WHERE user_id = O AND assigned_to = M1)
       + (SELECT count(*) FROM public.inventory_item_movements WHERE user_id = O AND created_by = M1)
       + (SELECT count(*) FROM public.inventory_asset_events   WHERE user_id = O AND created_by = M1)
       + (SELECT count(*) FROM public.report_instances         WHERE user_id = O AND created_by = M1 AND issued_by = M1)
       + (SELECT count(*) FROM public.report_exports           WHERE user_id = O AND generated_by = M1) INTO n;
  log := log || CASE WHEN n = 7 THEN 'OK   ' ELSE 'FALLA ' END || '3c datos del negocio intactos y con su autor: ' || n || ' de 7' || E'\n';

  -- ---------- 4. Cuentas independientes: solo se desligan ----------
  r := public.owner_delete_team_member(tm2);
  SELECT count(*) INTO n  FROM auth.users u JOIN public.products q ON q.user_id = u.id WHERE u.id = M2;
  SELECT count(*) INTO n2 FROM public.team_members WHERE id = tm2;
  log := log || CASE WHEN r->>'reason' = 'independent_account' AND n = 1 AND n2 = 0 THEN 'OK   ' ELSE 'FALLA ' END
      || '4a con productos propios: cuenta y producto=' || n || ' membresía=' || n2 || E'\n';

  r := public.owner_delete_team_member(tm3);
  SELECT count(*) INTO n  FROM auth.users u JOIN public.team_members t ON t.member_id = u.id AND t.owner_id = O2 WHERE u.id = M3;
  SELECT count(*) INTO n2 FROM public.team_members WHERE id = tm3;
  log := log || CASE WHEN r->>'reason' = 'independent_account' AND n = 1 AND n2 = 0 THEN 'OK   ' ELSE 'FALLA ' END
      || '4b activa en otro negocio: cuenta y su otro equipo=' || n || ' membresía aquí=' || n2 || E'\n';

  -- ---------- 5. Invitación pendiente ----------
  r := public.owner_delete_team_member(tm5);
  SELECT count(*) INTO n FROM public.team_members WHERE id = tm5;
  log := log || CASE WHEN r->>'reason' = 'pending_invite' AND n = 0 THEN 'OK   ' ELSE 'FALLA ' END || '5 invitación pendiente retirada' || E'\n';

  -- ---------- 5b. Miembro puro con caja y almacén propios: se borra todo lo suyo ----------
  BEGIN r := public.owner_delete_team_member(tm6); err := 'sin error';
  EXCEPTION WHEN OTHERS THEN err := SQLSTATE || ' ' || SQLERRM; END;
  SELECT (SELECT count(*) FROM auth.users WHERE id = M5)
       + (SELECT count(*) FROM public.accounts WHERE user_id = M5) + (SELECT count(*) FROM public.account_transfers WHERE user_id = M5)
       + (SELECT count(*) FROM public.recurring_transactions WHERE user_id = M5) + (SELECT count(*) FROM public.warehouses WHERE user_id = M5)
       + (SELECT count(*) FROM public.warehouse_locations WHERE user_id = M5) + (SELECT count(*) FROM public.warehouse_reason_codes WHERE user_id = M5)
       + (SELECT count(*) FROM public.warehouse_documents WHERE user_id = M5) INTO n;
  SELECT (SELECT count(*) FROM public.accounts WHERE user_id = O AND name LIKE 'TT caja%') + (SELECT count(*) FROM public.account_transfers WHERE user_id = O)
       + (SELECT count(*) FROM public.recurring_transactions WHERE user_id = O) + (SELECT count(*) FROM public.warehouses WHERE user_id = O AND name = 'TT almacén')
       + (SELECT count(*) FROM public.warehouse_locations WHERE user_id = O) + (SELECT count(*) FROM public.warehouse_reason_codes WHERE user_id = O AND label = 'TT')
       + (SELECT count(*) FROM public.warehouse_documents WHERE user_id = O AND doc_number = 'TT-propio') INTO n2;
  log := log || CASE WHEN err = 'sin error' AND n = 0 AND n2 = 8 THEN 'OK   ' ELSE 'FALLA ' END
      || '5b con caja y almacén propios: ' || err || ', restos suyos=' || n || ', lo del titular=' || n2 || ' de 8' || E'\n';

  -- ---------- 6. admin_delete_user sobre un miembro que trabajó ----------
  PERFORM set_config('request.jwt.claim.sub', A::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', A, 'role','authenticated','email','admin@prueba.invalid')::text, true);
  BEGIN PERFORM public.admin_delete_user(M4); err := 'sin error';
  EXCEPTION WHEN OTHERS THEN err := SQLSTATE || ' ' || SQLERRM; END;
  SELECT count(*) INTO n  FROM auth.users WHERE id = M4;
  SELECT count(*) INTO n2 FROM public.warehouse_documents WHERE user_id = O AND created_by = M4;
  log := log || CASE WHEN err = 'sin error' AND n = 0 AND n2 = 1 THEN 'OK   ' ELSE 'FALLA ' END
      || '6 el administrador elimina a un miembro: ' || err || ', comprobante conservado=' || n2 || E'\n';

  -- ---------- 7. El titular sigue intacto ----------
  SELECT count(*) INTO n FROM auth.users u JOIN public.products q ON q.user_id = u.id AND q.id = p WHERE u.id = O;
  log := log || CASE WHEN n = 1 THEN 'OK   ' ELSE 'FALLA ' END || '7 titular y su producto intactos' || E'\n';

  RAISE EXCEPTION 'ROLLBACK_MIEMBRO: %', E'\n' || log;
END;
$t$;

ROLLBACK;
