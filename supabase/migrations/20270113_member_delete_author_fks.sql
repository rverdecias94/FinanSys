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
-- No modifica ni borra ninguna fila. Idempotente.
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

NOTIFY pgrst, 'reload schema';

-- ============================================================================
-- ROLLBACK (solo posible mientras no se haya eliminado a ningún autor):
--   ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_user_id_fkey
--     FOREIGN KEY (user_id) REFERENCES auth.users(id);   -- y equivalentes
-- ============================================================================
