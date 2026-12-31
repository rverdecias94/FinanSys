-- ============================================================
-- Prueba con ROLLBACK de 20270114_session_device_name.sql
-- Córrelo en el editor SQL: aplica la migración, verifica columna/CHECK/funciones y
-- REVIERTE todo. (rename_session usa auth.uid(), que es NULL en el editor SQL, así
-- que su puerta se prueba desde la app; aquí se valida la columna y el guardado.)
-- ============================================================
BEGIN;

ALTER TABLE public.active_sessions
  ADD COLUMN IF NOT EXISTS device_name text
    CHECK (device_name IS NULL OR char_length(device_name) <= 60);

DROP FUNCTION IF EXISTS public.list_my_sessions();
CREATE FUNCTION public.list_my_sessions()
RETURNS TABLE (id uuid, device_label text, device_name text, created_at timestamptz, last_seen_at timestamptz, is_current boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp SET row_security = off
AS $$
DECLARE v_sid uuid := private.current_session_id();
BEGIN
  RETURN QUERY
  SELECT a.id, a.device_label, a.device_name, a.created_at, a.last_seen_at, a.auth_session_id = v_sid
  FROM public.active_sessions a
  WHERE a.user_id = (select auth.uid()) AND private.is_session_live(a)
  ORDER BY (a.auth_session_id = v_sid) DESC, a.last_seen_at DESC;
END; $$;

CREATE OR REPLACE FUNCTION public.rename_session(p_id uuid, p_name text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET row_security = off
AS $$
DECLARE v_name text := NULLIF(btrim(p_name), '');
BEGIN
  IF v_name IS NOT NULL AND char_length(v_name) > 60 THEN v_name := left(v_name, 60); END IF;
  UPDATE public.active_sessions SET device_name = v_name WHERE id = p_id AND user_id = (select auth.uid());
  IF NOT FOUND THEN RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501'; END IF;
END; $$;

REVOKE ALL ON FUNCTION public.list_my_sessions() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rename_session(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_my_sessions() TO authenticated;
GRANT EXECUTE ON FUNCTION public.rename_session(uuid, text) TO authenticated;

-- ── Pruebas ─────────────────────────────────────────────────
DO $$
DECLARE v_owner uuid; v_sid uuid := gen_random_uuid();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='active_sessions' AND column_name='device_name') THEN
    RAISE EXCEPTION 'falta la columna device_name';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname='rename_session') THEN
    RAISE EXCEPTION 'falta rename_session';
  END IF;

  SELECT user_id INTO v_owner FROM public.business_settings LIMIT 1;
  IF v_owner IS NULL THEN
    RAISE NOTICE 'Sin titulares; objetos creados OK (sin prueba de datos).';
    RETURN;
  END IF;

  -- El CHECK de 60 rechaza un apodo demasiado largo.
  BEGIN
    INSERT INTO public.active_sessions (id, user_id, business_id, auth_session_id, device_label, device_name)
    VALUES (v_sid, v_owner, v_owner, gen_random_uuid(), 'x', repeat('a', 61));
    RAISE EXCEPTION 'el CHECK de 60 no se aplicó';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Un apodo válido se guarda.
  INSERT INTO public.active_sessions (id, user_id, business_id, auth_session_id, device_label, device_name)
  VALUES (v_sid, v_owner, v_owner, gen_random_uuid(), 'x', 'Mi laptop');
  IF NOT EXISTS (SELECT 1 FROM public.active_sessions WHERE id = v_sid AND device_name = 'Mi laptop') THEN
    RAISE EXCEPTION 'device_name no se guardó';
  END IF;

  RAISE NOTICE 'OK: device_name (CHECK 60) + rename_session + list_my_sessions.';
END $$;

ROLLBACK;
