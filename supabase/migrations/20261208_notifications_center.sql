-- ============================================================
-- Centro de notificaciones in-app (Fase 1: esquema)
-- Fecha: 2026-12-08
-- ============================================================
-- Migración ADITIVA: no toca tablas existentes.
-- 1. notifications            → bandeja por negocio (business_id = id del titular).
-- 2. notification_preferences → un switch por tipo de aviso (jsonb tipo → bool).
-- 3. notification_default_enabled(type) → defaults (🟢 encendido / ⚪ apagado).
-- 4. private.push_notification(...)     → ÚNICA vía de inserción (respeta preferencias).
-- 5. create_business_notification(...)  → RPC para avisos detectados en el cliente.
-- 6. Publicación Realtime + limpieza diaria (pg_cron, tolerante).
--
-- Decisiones (Roberto, 2026-12-08): bandeja y "leído" COMPARTIDOS por negocio.
-- El sonido es preferencia del dispositivo (localStorage), no del negocio.
-- Los avisos de administración (/admin/planes) se insertan una vez por admin
-- de sistema con business_id = ese admin (cada admin es su propio "negocio").
-- ============================================================

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

-- ── 1. Bandeja ───────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.notifications (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id         uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  type                text NOT NULL CHECK (type ~ '^[a-z][a-z0-9_]{1,59}$'),
  title               text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  body                text CHECK (body IS NULL OR char_length(body) <= 1000),
  data                jsonb NOT NULL DEFAULT '{}'::jsonb,
  action_url          text CHECK (action_url IS NULL OR action_url ~ '^/'),
  severity            text NOT NULL DEFAULT 'info'
                        CHECK (severity IN ('info', 'success', 'warning', 'critical')),
  -- Quién provocó el aviso: no se le muestra a esa persona ("hecho por otro miembro").
  actor_id            uuid,
  -- Permiso necesario para verlo (p. ej. 'finanzas.view'); NULL = cualquiera del negocio.
  required_permission text,
  -- Idempotencia: el mismo hecho no genera dos avisos.
  dedupe_key          text,
  read                boolean NOT NULL DEFAULT false,
  read_at             timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS notifications_dedupe_uniq
  ON public.notifications (business_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS notifications_business_created_idx
  ON public.notifications (business_id, created_at DESC);

CREATE INDEX IF NOT EXISTS notifications_business_unread_idx
  ON public.notifications (business_id)
  WHERE read = false;

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- Ver: titular, o miembro activo del negocio con el permiso requerido; nunca el actor.
DROP POLICY IF EXISTS notifications_select ON public.notifications;
CREATE POLICY notifications_select ON public.notifications
  FOR SELECT TO authenticated
  USING (
    (actor_id IS NULL OR actor_id <> auth.uid())
    AND (
      business_id = auth.uid()
      OR (
        required_permission IS NULL
        AND EXISTS (
          SELECT 1 FROM public.team_members tm
          WHERE tm.owner_id = notifications.business_id
            AND tm.member_id = auth.uid()
            AND tm.status = 'active'
        )
      )
      OR (
        required_permission IS NOT NULL
        AND public.has_permission_secure(business_id, required_permission)
      )
    )
  );

-- Marcar leído: misma visibilidad. Solo se concede UPDATE sobre read/read_at.
DROP POLICY IF EXISTS notifications_update ON public.notifications;
CREATE POLICY notifications_update ON public.notifications
  FOR UPDATE TO authenticated
  USING (
    (actor_id IS NULL OR actor_id <> auth.uid())
    AND (
      business_id = auth.uid()
      OR (
        required_permission IS NULL
        AND EXISTS (
          SELECT 1 FROM public.team_members tm
          WHERE tm.owner_id = notifications.business_id
            AND tm.member_id = auth.uid()
            AND tm.status = 'active'
        )
      )
      OR (
        required_permission IS NOT NULL
        AND public.has_permission_secure(business_id, required_permission)
      )
    )
  )
  WITH CHECK (true);

REVOKE ALL ON public.notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.notifications TO authenticated;
GRANT UPDATE (read, read_at) ON public.notifications TO authenticated;

-- ── 2. Preferencias ──────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.notification_preferences (
  business_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  -- { "stock_low": true, "payable_overdue": false, ... }  (falta la clave = default del tipo)
  types       jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;

-- Leer: titular y su equipo activo. Escribir: solo el titular.
DROP POLICY IF EXISTS notification_prefs_select ON public.notification_preferences;
CREATE POLICY notification_prefs_select ON public.notification_preferences
  FOR SELECT TO authenticated
  USING (
    business_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.team_members tm
      WHERE tm.owner_id = notification_preferences.business_id
        AND tm.member_id = auth.uid()
        AND tm.status = 'active'
    )
  );

DROP POLICY IF EXISTS notification_prefs_insert ON public.notification_preferences;
CREATE POLICY notification_prefs_insert ON public.notification_preferences
  FOR INSERT TO authenticated
  WITH CHECK (business_id = auth.uid());

DROP POLICY IF EXISTS notification_prefs_update ON public.notification_preferences;
CREATE POLICY notification_prefs_update ON public.notification_preferences
  FOR UPDATE TO authenticated
  USING (business_id = auth.uid())
  WITH CHECK (business_id = auth.uid());

REVOKE ALL ON public.notification_preferences FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.notification_preferences TO authenticated;

-- ── 3. Defaults por tipo ─────────────────────────────────────
-- Mantener alineado con src/utils/notificationTypes.js (🟢 = true).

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
    -- Admin
    'admin_new_business', 'admin_payment_request', 'admin_free_subscription'
  ]);
$$;

-- ── 4. Inserción central (respeta preferencias) ──────────────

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
  p_required_permission text    DEFAULT NULL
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
    COALESCE(p_severity, 'info'), p_actor_id, p_dedupe_key, p_required_permission
  )
  ON CONFLICT (business_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION private.push_notification(uuid, text, text, text, jsonb, text, text, uuid, text, text)
  FROM PUBLIC, anon, authenticated;

-- ── 5. RPC para avisos detectados en el cliente ──────────────

CREATE OR REPLACE FUNCTION public.create_business_notification(
  p_type       text,
  p_title      text,
  p_body       text  DEFAULT NULL,
  p_data       jsonb DEFAULT '{}'::jsonb,
  p_action_url text  DEFAULT NULL,
  p_severity   text  DEFAULT 'info',
  p_dedupe_key text  DEFAULT NULL,
  p_required_permission text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid      uuid := auth.uid();
  v_business uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Mismo criterio que get_user_business_context: miembro activo → negocio del titular.
  SELECT tm.owner_id INTO v_business
  FROM public.team_members tm
  WHERE tm.member_id = v_uid AND tm.status = 'active'
  ORDER BY tm.created_at ASC
  LIMIT 1;

  RETURN private.push_notification(
    COALESCE(v_business, v_uid),
    p_type, p_title, p_body, p_data, p_action_url, p_severity,
    NULL,           -- avisos del cliente: sin actor, los ven todos los que tengan permiso
    p_dedupe_key, p_required_permission
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_business_notification(text, text, text, jsonb, text, text, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_business_notification(text, text, text, jsonb, text, text, text, text)
  TO authenticated;

-- ── 6. Realtime + limpieza ───────────────────────────────────

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'notifications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
  END IF;
EXCEPTION WHEN undefined_object THEN
  RAISE NOTICE 'Publicación supabase_realtime no existe; añadir public.notifications manualmente.';
END $$;

-- Conserva 90 días de historial.
DO $$
BEGIN
  BEGIN
    PERFORM cron.unschedule('purge-old-notifications');
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  PERFORM cron.schedule(
    'purge-old-notifications',
    '17 5 * * *',
    $job$DELETE FROM public.notifications WHERE created_at < now() - interval '90 days'$job$
  );
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron no disponible: la limpieza de notificaciones antiguas queda pendiente.';
END $$;

COMMIT;
