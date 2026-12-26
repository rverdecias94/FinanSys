-- ============================================================================
-- La tienda web pública exige plan EFECTIVO Élite (`ultra`).
--
-- Antes nada comprobaba el plan: al bajar de Élite la tienda seguía publicada y
-- recibiendo pedidos. Ahora se comprueba AL LEER y AL ENVIAR; no se toca
-- `store_enabled` ni la configuración, así que al volver a Élite reaparece igual.
--
-- 1) private.store_plan_active(negocio): regla única. Parte de get_effective_plan_id
--    (periodo de gracia y exención de superadmins incluidos) y, como
--    get_effective_plan_state, trata una cuenta suspendida/eliminada como bloqueada.
-- 2) Se añade esa condición a las cuatro puertas públicas, parcheando la definición
--    VIVA (una sola línea en cada una; firma, permisos y resto del cuerpo intactos):
--      get_store, get_public_catalog (catálogo antiguo, sin uso en la app pero
--      abierto a anónimos), submit_public_catalog_order, can_upload_payment_proof.
--
-- NO cambian, a propósito: accept_store_order, set_catalog_order_status y
-- get_store_order (los pedidos ya recibidos se resuelven y el comprador los sigue
-- viendo) ni las RPC del Mostrador (Negocio y Élite).
-- Idempotente. Prueba con rollback: supabase/tests/store_requires_elite_prod_rollback.sql
-- ============================================================================

-- 1) Regla única ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.store_plan_active(p_business uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
SET row_security TO 'off'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.system_admins AS sa WHERE sa.user_id = p_business)
      OR (
        COALESCE(public.get_effective_plan_id(p_business) = 'ultra', false)
        AND NOT EXISTS (
          SELECT 1 FROM public.account_status AS acc
          WHERE acc.user_id = p_business AND acc.status IN ('suspended', 'deleted')
        )
      );
$function$;

-- Solo la usan funciones SECURITY DEFINER; nadie la llama desde la API.
REVOKE ALL ON FUNCTION private.store_plan_active(uuid) FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION private.store_plan_active(uuid) IS
  'true si el negocio puede tener su tienda web abierta: plan efectivo ultra (con gracia), superadmin exento, cuenta no suspendida.';

-- 2) Puertas públicas -------------------------------------------------------------
DO $patch$
DECLARE
  v_t   record;
  v_def text;
BEGIN
  FOR v_t IN
    SELECT * FROM (VALUES
      ('public.get_store(text)',
       'AND settings.store_enabled = true',   'settings.user_id'),
      ('public.get_public_catalog(text)',
       'WHERE settings.catalog_enabled = true', 'settings.user_id'),
      ('public.submit_public_catalog_order(text, text, text, text, jsonb, text, text, text, bigint, text, text, jsonb)',
       'WHERE settings.catalog_enabled = true', 'settings.user_id'),
      ('public.can_upload_payment_proof(text)',
       'AND s.store_enabled = true',          's.user_id')
    ) AS t(sig, anchor, owner_col)
  LOOP
    v_def := pg_get_functiondef(v_t.sig::regprocedure);
    CONTINUE WHEN position('private.store_plan_active' IN v_def) > 0; -- ya parcheada

    IF (length(v_def) - length(replace(v_def, v_t.anchor, ''))) / length(v_t.anchor) <> 1 THEN
      RAISE EXCEPTION '% cambió: no se encontró una sola vez «%»', v_t.sig, v_t.anchor;
    END IF;

    EXECUTE replace(v_def, v_t.anchor,
      v_t.anchor || ' AND private.store_plan_active(' || v_t.owner_col || ')');
  END LOOP;
END
$patch$;
