-- ============================================================
-- Apodo editable por el usuario para cada dispositivo de «Mis dispositivos».
-- device_name (NULL = usar la etiqueta del navegador). El usuario solo renombra
-- sus propias sesiones. Requiere 20270112_active_sessions.sql.
-- Idempotente (ADD COLUMN IF NOT EXISTS / DROP FUNCTION IF EXISTS / CREATE OR REPLACE).
-- ============================================================
BEGIN;

ALTER TABLE public.active_sessions
  ADD COLUMN IF NOT EXISTS device_name text
    CHECK (device_name IS NULL OR char_length(device_name) <= 60);

-- list_my_sessions ahora devuelve device_name. Cambiar el RETURNS TABLE obliga a DROP + CREATE.
DROP FUNCTION IF EXISTS public.list_my_sessions();
CREATE FUNCTION public.list_my_sessions()
RETURNS TABLE (
  id uuid,
  device_label text,
  device_name text,
  created_at timestamptz,
  last_seen_at timestamptz,
  is_current boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_sid uuid := private.current_session_id();
BEGIN
  RETURN QUERY
  SELECT a.id, a.device_label, a.device_name, a.created_at, a.last_seen_at, a.auth_session_id = v_sid
  FROM public.active_sessions a
  WHERE a.user_id = (select auth.uid()) AND private.is_session_live(a)
  ORDER BY (a.auth_session_id = v_sid) DESC, a.last_seen_at DESC;
END;
$$;

-- Renombrar una sesión PROPIA. Vacío/espacios = quitar el apodo (vuelve a la etiqueta).
CREATE OR REPLACE FUNCTION public.rename_session(p_id uuid, p_name text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_name text := NULLIF(btrim(p_name), '');
BEGIN
  IF v_name IS NOT NULL AND char_length(v_name) > 60 THEN
    v_name := left(v_name, 60);
  END IF;
  UPDATE public.active_sessions
     SET device_name = v_name
   WHERE id = p_id AND user_id = (select auth.uid());
  -- Ajena e inexistente dan el mismo error (no revela si el id existe).
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.list_my_sessions() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rename_session(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_my_sessions() TO authenticated;
GRANT EXECUTE ON FUNCTION public.rename_session(uuid, text) TO authenticated;

COMMIT;
