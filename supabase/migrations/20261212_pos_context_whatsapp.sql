-- Mostrador: el contexto del POS incluye el número de WhatsApp de la tienda (para enviar el recibo).
-- El Cajero no puede leer business_settings por RLS; la RPC (SECURITY DEFINER) lo expone solo con pos.use.

BEGIN;

CREATE OR REPLACE FUNCTION public.pos_get_context(p_date date DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
DECLARE
  v_business uuid := public.get_current_business_id();
  v_date     date := COALESCE(p_date, (now() AT TIME ZONE 'America/Havana')::date);
  v_rates    jsonb := '{}'::jsonb;
  v_missing  jsonb := '[]'::jsonb;
  v_codes    jsonb := '[]'::jsonb;
  v_c        record;
  v_r        numeric;
BEGIN
  IF v_business IS NULL OR NOT public.has_permission_secure(v_business, 'pos.use') THEN
    RAISE EXCEPTION 'No autorizado: requiere permiso pos.use' USING ERRCODE = '42501';
  END IF;

  FOR v_c IN
    SELECT upper(bc.currency_code) AS code
    FROM public.business_currencies bc
    WHERE bc.user_id = v_business AND bc.is_active = true
    GROUP BY upper(bc.currency_code)
    ORDER BY 1
  LOOP
    v_codes := v_codes || to_jsonb(v_c.code);
    v_r := public.pos_cup_per_unit(v_business, v_c.code, v_date, false);
    IF v_r IS NULL THEN
      v_missing := v_missing || to_jsonb(v_c.code);
    ELSE
      v_rates := v_rates || jsonb_build_object(v_c.code, round(v_r, 6));
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'business_id', v_business,
    'business_name', (SELECT s.store_name FROM public.business_settings s WHERE s.user_id = v_business),
    'store_whatsapp', (SELECT NULLIF(btrim(s.store_whatsapp), '') FROM public.business_settings s WHERE s.user_id = v_business),
    'income_accounts', COALESCE(
      (SELECT s.store_income_accounts FROM public.business_settings s WHERE s.user_id = v_business),
      '{}'::jsonb),
    'accounts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', a.id, 'name', a.name, 'currency_code', a.currency_code, 'type', a.type
             ) ORDER BY a.currency_code, a.name)
      FROM public.accounts a
      WHERE a.user_id = v_business AND a.is_active = true
    ), '[]'::jsonb),
    'fx', jsonb_build_object(
      'date', v_date,
      'currencies', v_codes,
      'cup_per_unit', v_rates,
      'missing', v_missing
    ),
    'products', COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.name)
      FROM (
        SELECT pr.id, pr.name, pr.category, pr.unit_price, pr.currency, pr.stock,
               pr.stock_unit, pr.sku, pr.barcode
        FROM public.products pr
        WHERE pr.user_id = v_business AND pr.is_for_sale = true
        ORDER BY pr.name
        LIMIT 500
      ) p
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.pos_get_context(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_get_context(date) TO authenticated;

COMMIT;
