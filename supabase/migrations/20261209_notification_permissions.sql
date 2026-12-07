-- ════════════════════════════════════════════════════════════════════════════
-- Permisos de notificaciones por rol (módulo «Notificaciones»)
-- Aplicar A MANO en el SQL Editor de Supabase (idempotente: se puede repetir).
-- Requiere: 20261208_notifications_center.sql (tabla notifications + private.push_notification).
--
-- Qué hace:
--   1. Crea 4 permisos en public.permissions (módulo 'Notificaciones'):
--        notifications.finance   → pagos recurrentes, cobros, movimientos del equipo
--        notifications.warehouse → stock bajo/agotado, movimientos del equipo
--        notifications.store     → pedidos nuevos y entregas por coordinar
--        notifications.team      → nuevos miembros e invitaciones
--   2. notification_type_permission(tipo) → permiso que exige cada tipo de aviso
--      ('owner' = ningún rol lo tiene: solo lo ve el titular).
--   3. private.push_notification ahora SIEMPRE fija required_permission con ese mapeo
--      (ignora p_required_permission; el parámetro se mantiene por compatibilidad).
--   4. Backfill: los roles que ya veían finanzas / almacén / equipo reciben el permiso
--      de notificaciones equivalente, y los avisos existentes se re-etiquetan.
--
-- La RLS de public.notifications NO cambia: ya usa has_permission_secure(business_id,
-- required_permission) y el titular pasa por business_id = auth.uid().
-- Mantener alineado con NOTIFICATION_GROUPS en src/utils/notificationTypes.js
-- (lo vigila src/utils/notificationTypes.test.js).
-- ════════════════════════════════════════════════════════════════════════════

BEGIN;

-- ── 1. Permisos ─────────────────────────────────────────────────────────────

INSERT INTO public.permissions (code, module, description) VALUES
  ('notifications.finance',   'Notificaciones', 'Recibir avisos de dinero: pagos recurrentes, cobros y movimientos del equipo'),
  ('notifications.warehouse', 'Notificaciones', 'Recibir avisos de almacén: stock bajo, productos agotados y movimientos del equipo'),
  ('notifications.store',     'Notificaciones', 'Recibir avisos de la tienda: pedidos nuevos y entregas por coordinar'),
  ('notifications.team',      'Notificaciones', 'Recibir avisos del equipo: nuevos miembros e invitaciones')
ON CONFLICT (code) DO UPDATE
  SET module      = EXCLUDED.module,
      description = EXCLUDED.description;

-- ── 2. Tipo de aviso → permiso requerido ────────────────────────────────────

CREATE OR REPLACE FUNCTION public.notification_type_permission(p_type text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT CASE
    WHEN p_type = ANY (ARRAY[
      'recurring_due', 'recurring_auto_registered', 'receivable_overdue', 'payable_overdue',
      'account_low_balance', 'expense_unusual', 'member_finance_activity'
    ]) THEN 'notifications.finance'
    WHEN p_type = ANY (ARRAY[
      'stock_low', 'stock_out', 'member_stock_activity', 'stock_count_diff'
    ]) THEN 'notifications.warehouse'
    WHEN p_type = ANY (ARRAY[
      'store_order_new', 'store_order_shipping', 'store_order_decision'
    ]) THEN 'notifications.store'
    WHEN p_type = ANY (ARRAY[
      'member_joined', 'invitation_expiring', 'member_removed'
    ]) THEN 'notifications.team'
    -- plan, sistema, admin y cualquier tipo nuevo sin mapear: solo el titular.
    ELSE 'owner'
  END;
$$;

-- ── 3. Inserción central: el permiso sale del tipo ──────────────────────────
-- Mismo cuerpo y firma que 20261208_notifications_center.sql (sección 4), salvo
-- que required_permission = notification_type_permission(p_type).

CREATE OR REPLACE FUNCTION private.push_notification(
  p_business_id         uuid,
  p_type                text,
  p_title               text,
  p_body                text    DEFAULT NULL,
  p_data                jsonb   DEFAULT '{}'::jsonb,
  p_action_url          text    DEFAULT NULL,
  p_severity            text    DEFAULT 'info',
  p_actor_id            uuid    DEFAULT NULL,
  p_dedupe_key          text    DEFAULT NULL,
  p_required_permission text    DEFAULT NULL   -- ignorado: se mantiene por compatibilidad
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_pref    jsonb;
  v_enabled boolean;
  v_id      uuid;
BEGIN
  IF p_business_id IS NULL OR p_type IS NULL OR p_title IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT np.types -> p_type INTO v_pref
  FROM public.notification_preferences np
  WHERE np.business_id = p_business_id;

  v_enabled := CASE
    WHEN v_pref IS NOT NULL AND jsonb_typeof(v_pref) = 'boolean' THEN (v_pref #>> '{}')::boolean
    ELSE public.notification_default_enabled(p_type)
  END;

  IF NOT v_enabled THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.notifications (
    business_id, type, title, body, data, action_url, severity,
    actor_id, dedupe_key, required_permission
  ) VALUES (
    p_business_id, p_type, p_title, p_body, COALESCE(p_data, '{}'::jsonb), p_action_url,
    COALESCE(p_severity, 'info'), p_actor_id, p_dedupe_key,
    public.notification_type_permission(p_type)
  )
  ON CONFLICT (business_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION private.push_notification(uuid, text, text, text, jsonb, text, text, uuid, text, text)
  FROM PUBLIC, anon, authenticated;

-- ── 4. Backfill ─────────────────────────────────────────────────────────────
-- Quien ya veía un módulo conserva sus avisos: ningún miembro pierde de golpe lo que recibía.

INSERT INTO public.role_permissions (role_id, permission_id)
SELECT rp.role_id, np.id
FROM public.role_permissions rp
JOIN public.permissions src ON src.id = rp.permission_id
JOIN public.permissions np
  ON np.code = CASE src.code
    WHEN 'finanzas.view'  THEN 'notifications.finance'
    WHEN 'warehouse.view' THEN 'notifications.warehouse'
    WHEN 'team.manage'    THEN 'notifications.team'
  END
WHERE src.code IN ('finanzas.view', 'warehouse.view', 'team.manage')
  AND NOT EXISTS (
    SELECT 1 FROM public.role_permissions x
    WHERE x.role_id = rp.role_id AND x.permission_id = np.id
  )
ON CONFLICT DO NOTHING;

-- Re-etiqueta los avisos ya guardados con el mapeo nuevo.
UPDATE public.notifications
SET required_permission = public.notification_type_permission(type)
WHERE required_permission IS DISTINCT FROM public.notification_type_permission(type);

COMMIT;
