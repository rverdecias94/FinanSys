-- ============================================================================
-- Seguimiento de pedidos del Sitio Web, sin cuentas de comprador.
--
-- 1) catalog_orders.tracking_token: código secreto, largo y aleatorio por pedido
--    (24 caracteres URL-safe, 144 bits). Los pedidos ya existentes reciben el suyo.
-- 2) submit_public_catalog_order devuelve `tracking_token` (parche sobre la
--    definición de producción: solo se añade una clave al RETURN; firma intacta).
-- 3) get_store_order(token): RPC pública (anon) con estado y detalle del pedido.
--    NO devuelve contacto, dirección, notas ni comprobantes del comprador.
-- Idempotente. Las RPC de venta (accept_store_order, set_catalog_order_status) no cambian.
-- ============================================================================

-- 1) Columna ------------------------------------------------------------------
ALTER TABLE public.catalog_orders
  ADD COLUMN IF NOT EXISTS tracking_token text
  DEFAULT replace(replace(encode(extensions.gen_random_bytes(18), 'base64'), '+', '-'), '/', '_');

UPDATE public.catalog_orders
SET tracking_token = replace(replace(encode(extensions.gen_random_bytes(18), 'base64'), '+', '-'), '/', '_')
WHERE tracking_token IS NULL;

ALTER TABLE public.catalog_orders ALTER COLUMN tracking_token SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS catalog_orders_tracking_token_key
  ON public.catalog_orders (tracking_token);

-- 2) submit_public_catalog_order devuelve el token ------------------------------
DO $patch$
DECLARE
  v_def text := pg_get_functiondef(
    'public.submit_public_catalog_order(text, text, text, text, jsonb, text, text, text, bigint, text, text, jsonb)'::regprocedure);
  v_old text := '''payment_method'', v_payment_method';
  v_new text := '''payment_method'', v_payment_method,'
    || ' ''tracking_token'', (SELECT o.tracking_token FROM public.catalog_orders AS o WHERE o.id = v_order_id)';
BEGIN
  IF position('''tracking_token''' IN v_def) > 0 THEN
    RETURN; -- ya parcheada
  END IF;
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'submit_public_catalog_order cambió: no se encontró una sola vez el RETURN esperado';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$patch$;

-- 3) Consulta pública por token -------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_store_order(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
SET row_security TO 'off'
AS $function$
DECLARE
  v_order public.catalog_orders%ROWTYPE;
BEGIN
  -- Token con formato inválido: misma respuesta que uno inexistente (sin pistas).
  IF p_token IS NULL OR p_token !~ '^[A-Za-z0-9_-]{20,64}$' THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_order FROM public.catalog_orders AS o WHERE o.tracking_token = p_token;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'store', (
      SELECT jsonb_build_object(
        'name', s.store_name,
        'slug', s.catalog_slug,
        'whatsapp', NULLIF(btrim(s.store_whatsapp), ''),
        'color', s.store_color)
      FROM public.business_settings AS s WHERE s.user_id = v_order.business_id),
    'order_number', v_order.order_number,
    'status', v_order.status,
    'created_at', v_order.created_at,
    'updated_at', v_order.updated_at,
    'delivery_method', v_order.delivery_method,
    'delivery_zone_label', v_order.delivery_zone_label,
    'shipping_fee', v_order.shipping_fee,
    'shipping_currency', v_order.shipping_currency,
    -- Cobros: solo moneda y método (sin el enlace del comprobante).
    'payments', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('currency', p.e ->> 'currency', 'method', p.e ->> 'method'))
      FROM jsonb_array_elements(COALESCE(v_order.payments, '[]'::jsonb)) AS p(e)), '[]'::jsonb),
    'payment_method', v_order.payment_method,
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'name', i.product_name,
               'quantity', i.quantity,
               'unit_price', i.unit_price,
               'currency', i.currency,
               'stock_unit', i.stock_unit) ORDER BY i.id)
      FROM public.catalog_order_items AS i WHERE i.order_id = v_order.id), '[]'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_store_order(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_store_order(text) TO anon, authenticated;
