-- ============================================================================
-- FIX · Eliminar a un miembro «puro» fallaba con 23503 (clave foránea)
--
-- Problema: `owner_delete_team_member` anota la baja en `audit_logs` con
-- user_id = miembro y después borra su cuenta de `auth.users`. La clave foránea
-- `audit_logs_user_id_fkey` (sin ON DELETE) impedía ese borrado y se deshacía
-- todo. Lo mismo pasaba con cualquier fila donde el miembro figure como AUTOR:
-- comprobantes de Almacén, movimientos/eventos de Inventario, reservas, informes.
-- `admin_delete_user` sufría el mismo bloqueo con las columnas de autor.
--
-- Decisión: quitar esas claves foráneas y CONSERVAR el identificador del autor.
--   · CLAUDE.md §4.2: los audit_logs nunca se borran y conservan user_id/user_email
--     → ni CASCADE (borraría datos del negocio) ni SET NULL (perdería al autor).
--   · Es el patrón que ya siguen audit_logs.actor_id, account_transfers.created_by,
--     period_locks.updated_by, notifications.actor_id y pos_shift_closures.cashier_id.
--   · El correo del autor se sigue pudiendo consultar en audit_logs.
--
-- NO se tocan las claves de PROPIEDAD (`user_id` = titular del negocio) ni las que
-- solo escribe un administrador del sistema (payments.recorded_by,
-- subscriptions.approved_by/cancelled_by, plan_change_requests.reviewed_by,
-- account_status.updated_by): no bloquean la baja de un miembro.
--
-- Además, `owner_delete_team_member` limpia los restos de un negocio propio que el
-- miembro abrió antes de entrar al equipo (caja, almacén por defecto, recurrentes…),
-- que bloqueaban la baja igual. Es la función de 20260623 con ese bloque añadido:
-- la clasificación de «cuenta independiente» NO cambia.
--
-- Aplicarla no modifica ni borra ninguna fila. Idempotente.
-- ============================================================================

-- Si alguna tabla está ocupada, fallar pronto en vez de dejar la app esperando.
SET LOCAL lock_timeout = '5s';

-- Auditoría
ALTER TABLE public.audit_logs                DROP CONSTRAINT IF EXISTS audit_logs_user_id_fkey;

-- Almacén
ALTER TABLE public.warehouse_documents       DROP CONSTRAINT IF EXISTS warehouse_documents_created_by_fkey;
ALTER TABLE public.warehouse_documents       DROP CONSTRAINT IF EXISTS warehouse_documents_approved_by_fkey;
ALTER TABLE public.stock_reservations        DROP CONSTRAINT IF EXISTS stock_reservations_created_by_fkey;
ALTER TABLE public.warehouse_tasks           DROP CONSTRAINT IF EXISTS warehouse_tasks_assigned_to_fkey;

-- Inventario
ALTER TABLE public.inventory_item_movements  DROP CONSTRAINT IF EXISTS inventory_item_movements_created_by_fkey;
ALTER TABLE public.inventory_asset_events    DROP CONSTRAINT IF EXISTS inventory_asset_events_created_by_fkey;

-- Informes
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

-- ============================================================================
-- ROLLBACK (solo posible mientras no se haya eliminado a ningún autor):
--   ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_user_id_fkey
--     FOREIGN KEY (user_id) REFERENCES auth.users(id);   -- y equivalentes
--   y re-aplicar 20260623_fix_owner_delete_member_independence.sql (función anterior).
-- ============================================================================
