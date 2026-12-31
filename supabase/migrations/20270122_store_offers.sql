-- ============================================================================
-- Ofertas y cupones del Sitio Web (plan Élite).
-- Diseño: docs/superpowers/specs/2026-12-26-ofertas-cupones-design.md
-- Requiere 20270121_store_requires_elite.sql (private.store_plan_active).
--
--  1) store_offers / store_coupons: solo el titular las lee; crear y editar exige Élite.
--  2) Pedido: catalog_orders.coupon_id|coupon_code y catalog_order_items.list_price|discount.
--     Importe neto de una línea = quantity * unit_price - discount.
--  3) private.price_store_cart: ÚNICO cálculo de precio, oferta y cupón.
--  4) quote_store_order: total con cupón para la tienda (anónimo, no crea nada).
--  5) accept_store_order, get_store_order y get_store_orders_for_stats: importe neto.
--     Con discount = 0 devuelven exactamente lo mismo que antes.
-- Idempotente. Prueba con rollback: supabase/tests/store_offers_prod_rollback.sql
-- ============================================================================

DO $req$
BEGIN
  IF to_regprocedure('private.store_plan_active(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Aplica antes 20270121_store_requires_elite.sql (falta private.store_plan_active)';
  END IF;
END
$req$;

-- 1) Tablas ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.store_offers (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  product_id  bigint NOT NULL REFERENCES public.products (id) ON DELETE CASCADE,
  offer_price numeric(12,2) NOT NULL CHECK (offer_price > 0),
  currency    text NOT NULL CHECK (currency ~ '^[A-Z]{2,6}$'),
  starts_on   date NOT NULL,
  ends_on     date NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT store_offers_dates_chk CHECK (ends_on >= starts_on),
  CONSTRAINT store_offers_one_per_product UNIQUE (user_id, product_id)
);
CREATE INDEX IF NOT EXISTS store_offers_product_idx ON public.store_offers (product_id);

CREATE TABLE IF NOT EXISTS public.store_coupons (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  code         text NOT NULL CHECK (code ~ '^[A-Z0-9]{4,20}$'),
  kind         text NOT NULL CHECK (kind IN ('percent', 'amount')),
  value        numeric(12,2) NOT NULL CHECK (value > 0),
  currency     text CHECK (currency ~ '^[A-Z]{2,6}$'),
  min_purchase numeric(12,2),
  ends_on      date NOT NULL,
  max_uses     integer CHECK (max_uses > 0),
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT store_coupons_code_key UNIQUE (user_id, code),
  -- Porcentaje: 1 a 90, sin moneda. Monto fijo: una moneda y compra mínima mayor que el monto.
  CONSTRAINT store_coupons_kind_chk CHECK (
    (kind = 'percent' AND value BETWEEN 1 AND 90 AND currency IS NULL AND min_purchase IS NULL)
    OR (kind = 'amount' AND currency IS NOT NULL AND min_purchase IS NOT NULL AND min_purchase > value)
  )
);

-- ¿El usuario que llama puede crear ofertas? (envoltura de private, que la API no ve).
CREATE OR REPLACE FUNCTION public.my_store_plan_active()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT auth.uid() IS NOT NULL AND private.store_plan_active(auth.uid());
$function$;
REVOKE ALL ON FUNCTION public.my_store_plan_active() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_store_plan_active() TO authenticated;

ALTER TABLE public.store_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_coupons ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.store_offers, public.store_coupons FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.store_offers, public.store_coupons TO authenticated;

DROP POLICY IF EXISTS store_offers_owner_read ON public.store_offers;
CREATE POLICY store_offers_owner_read ON public.store_offers
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS store_offers_owner_insert ON public.store_offers;
CREATE POLICY store_offers_owner_insert ON public.store_offers
  FOR INSERT TO authenticated WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT public.my_store_plan_active())
    AND EXISTS (SELECT 1 FROM public.products AS p WHERE p.id = product_id AND p.user_id = (SELECT auth.uid())));
DROP POLICY IF EXISTS store_offers_owner_update ON public.store_offers;
CREATE POLICY store_offers_owner_update ON public.store_offers
  FOR UPDATE TO authenticated USING (user_id = (SELECT auth.uid()))
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT public.my_store_plan_active())
    AND EXISTS (SELECT 1 FROM public.products AS p WHERE p.id = product_id AND p.user_id = (SELECT auth.uid())));
DROP POLICY IF EXISTS store_offers_owner_delete ON public.store_offers;
CREATE POLICY store_offers_owner_delete ON public.store_offers
  FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS store_coupons_owner_read ON public.store_coupons;
CREATE POLICY store_coupons_owner_read ON public.store_coupons
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS store_coupons_owner_insert ON public.store_coupons;
CREATE POLICY store_coupons_owner_insert ON public.store_coupons
  FOR INSERT TO authenticated WITH CHECK (
    user_id = (SELECT auth.uid()) AND (SELECT public.my_store_plan_active()));
DROP POLICY IF EXISTS store_coupons_owner_update ON public.store_coupons;
CREATE POLICY store_coupons_owner_update ON public.store_coupons
  FOR UPDATE TO authenticated USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.my_store_plan_active()));
DROP POLICY IF EXISTS store_coupons_owner_delete ON public.store_coupons;
CREATE POLICY store_coupons_owner_delete ON public.store_coupons
  FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));

-- 2) Pedido ----------------------------------------------------------------------
ALTER TABLE public.catalog_orders
  ADD COLUMN IF NOT EXISTS coupon_id bigint REFERENCES public.store_coupons (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS coupon_code text;
CREATE INDEX IF NOT EXISTS catalog_orders_coupon_idx
  ON public.catalog_orders (coupon_id) WHERE coupon_id IS NOT NULL;

ALTER TABLE public.catalog_order_items
  ADD COLUMN IF NOT EXISTS list_price numeric(12,2),
  ADD COLUMN IF NOT EXISTS discount numeric(12,2) NOT NULL DEFAULT 0;
DO $chk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'catalog_order_items_discount_chk') THEN
    ALTER TABLE public.catalog_order_items
      ADD CONSTRAINT catalog_order_items_discount_chk CHECK (discount >= 0);
  END IF;
END
$chk$;
COMMENT ON COLUMN public.catalog_order_items.list_price IS
  'Precio normal cuando la línea se vendió en oferta (unit_price = precio de oferta). NULL = sin oferta.';
COMMENT ON COLUMN public.catalog_order_items.discount IS
  'Parte del cupón que toca a la línea, en su moneda. Neto = quantity * unit_price - discount.';

-- 3) Cálculo único ----------------------------------------------------------------
-- Precio de oferta vigente ese día, o NULL. Se ignora si ya no rebaja o si cambió la moneda.
CREATE OR REPLACE FUNCTION private.active_offer_price(
  p_business uuid, p_product bigint, p_unit_price numeric, p_currency text, p_on date)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
SET row_security TO 'off'
AS $function$
  SELECT o.offer_price
  FROM public.store_offers AS o
  WHERE o.user_id = p_business
    AND o.product_id = p_product
    AND o.currency = upper(COALESCE(p_currency, 'USD'))
    AND p_on BETWEEN o.starts_on AND o.ends_on
    AND o.offer_price < round(COALESCE(p_unit_price, 0), 2);
$function$;
REVOKE ALL ON FUNCTION private.active_offer_price(uuid, bigint, numeric, text, date) FROM PUBLIC, anon, authenticated;

-- Precio, oferta y cupón de un carrito cuyo FORMATO ya está validado. No comprueba stock ni plan.
-- Productos que no estén a la venta en la web no salen en `lines` (quien llama decide).
-- Si el cupón no sirve, `coupon_error` lo explica y los totales van sin cupón.
CREATE OR REPLACE FUNCTION private.price_store_cart(
  p_business uuid, p_items jsonb, p_coupon_code text, p_at timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
SET row_security TO 'off'
AS $function$
DECLARE
  v_today     date := (p_at AT TIME ZONE 'America/Havana')::date;
  v_code      text := upper(regexp_replace(COALESCE(p_coupon_code, ''), '\s', '', 'g'));
  v_lines     jsonb;
  v_coupon    public.store_coupons%ROWTYPE;
  v_error     text;
  v_uses      bigint;
  v_base      record;
  v_discounts jsonb := '{}'::jsonb;
  v_amount    numeric;
  v_totals    jsonb;
BEGIN
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'product_id', p.id,
           'quantity',   (i.value ->> 'quantity')::numeric,
           'unit_price', COALESCE(o.price, round(COALESCE(p.unit_price, 0), 2)),
           'list_price', CASE WHEN o.price IS NOT NULL THEN round(p.unit_price, 2) END,
           'currency',   COALESCE(p.currency, 'USD'),
           'discount',   0) ORDER BY p.id), '[]'::jsonb)
    INTO v_lines
  FROM jsonb_array_elements(p_items) AS i(value)
  JOIN public.products AS p
    ON p.id = (i.value ->> 'product_id')::bigint
   AND p.user_id = p_business
   AND p.is_for_sale = true
   AND p.sale_channel IN ('all', 'store')
  CROSS JOIN LATERAL (
    SELECT private.active_offer_price(p_business, p.id, p.unit_price, p.currency, v_today) AS price) AS o;

  IF v_code <> '' THEN
    SELECT * INTO v_coupon FROM public.store_coupons AS c
    WHERE c.user_id = p_business AND c.code = v_code;

    -- Inexistente, pausado o vencido: mismo mensaje, para no dar pistas de códigos.
    IF v_coupon.id IS NULL OR NOT v_coupon.is_active OR v_coupon.ends_on < v_today THEN
      v_error := 'Este cupón no es válido o ya venció.';
    ELSE
      IF v_coupon.max_uses IS NOT NULL THEN
        SELECT count(*) INTO v_uses FROM public.catalog_orders AS co
        WHERE co.coupon_id = v_coupon.id AND co.status <> 'rejected';
        IF v_uses >= v_coupon.max_uses THEN v_error := 'Este cupón ya se agotó.'; END IF;
      END IF;

      IF v_error IS NULL THEN
        -- Solo cuentan los productos sin oferta; cada moneda por separado, nunca se convierte.
        FOR v_base IN
          SELECT l.value ->> 'currency' AS currency,
                 round(SUM((l.value ->> 'quantity')::numeric * (l.value ->> 'unit_price')::numeric), 2) AS base
          FROM jsonb_array_elements(v_lines) AS l(value)
          WHERE l.value ->> 'list_price' IS NULL
          GROUP BY 1
        LOOP
          CONTINUE WHEN v_coupon.kind = 'amount'
            AND (upper(v_base.currency) <> v_coupon.currency OR v_base.base < v_coupon.min_purchase);
          v_amount := CASE WHEN v_coupon.kind = 'percent' THEN round(v_base.base * v_coupon.value / 100, 2)
                           ELSE v_coupon.value END;
          -- Una moneda nunca queda en cero (los cobros exigen importe positivo).
          v_amount := LEAST(v_amount, v_base.base - 0.01);
          IF v_amount > 0 THEN
            v_discounts := v_discounts || jsonb_build_object(v_base.currency, v_amount);
          END IF;
        END LOOP;

        IF v_discounts = '{}'::jsonb THEN
          v_error := CASE
            WHEN v_coupon.kind = 'amount' THEN
              'Este cupón necesita una compra mínima de ' || to_char(v_coupon.min_purchase, 'FM999999990.00') || ' '
              || v_coupon.currency || ' en productos sin oferta.'
            ELSE 'Este cupón no incluye productos en oferta.' END;
        ELSE
          -- Reparto proporcional con redondeo acumulado: las partes suman el descuento exacto.
          SELECT jsonb_agg(CASE WHEN d.total IS NULL THEN w.line ELSE
                   jsonb_set(w.line, '{discount}', to_jsonb(
                     round(d.total * w.cum / NULLIF(w.sum_all, 0), 2)
                     - round(d.total * (w.cum - w.gross) / NULLIF(w.sum_all, 0), 2))) END ORDER BY w.ord)
            INTO v_lines
          FROM (
            SELECT g.*, SUM(g.gross) OVER (PARTITION BY g.cur, g.eligible ORDER BY g.ord) AS cum,
                   SUM(g.gross) OVER (PARTITION BY g.cur, g.eligible) AS sum_all
            FROM (
              SELECT l.value AS line, l.ord, l.value ->> 'currency' AS cur,
                     (l.value ->> 'list_price') IS NULL AS eligible,
                     (l.value ->> 'quantity')::numeric * (l.value ->> 'unit_price')::numeric AS gross
              FROM jsonb_array_elements(v_lines) WITH ORDINALITY AS l(value, ord)
            ) AS g
          ) AS w
          CROSS JOIN LATERAL (
            SELECT CASE WHEN w.eligible THEN (v_discounts ->> w.cur)::numeric END AS total) AS d;
        END IF;
      END IF;
    END IF;
  END IF;

  SELECT COALESCE(jsonb_object_agg(t.cur, t.net), '{}'::jsonb) INTO v_totals
  FROM (
    SELECT l.value ->> 'currency' AS cur,
           round(SUM((l.value ->> 'quantity')::numeric * (l.value ->> 'unit_price')::numeric
                     - (l.value ->> 'discount')::numeric), 2) AS net
    FROM jsonb_array_elements(v_lines) AS l(value)
    GROUP BY 1
  ) AS t;

  RETURN jsonb_build_object(
    'lines', v_lines,
    'totals', v_totals,
    'coupon', CASE WHEN v_code <> '' AND v_error IS NULL THEN
      jsonb_build_object('id', v_coupon.id, 'code', v_coupon.code, 'discounts', v_discounts) END,
    'coupon_error', v_error);
END;
$function$;
REVOKE ALL ON FUNCTION private.price_store_cart(uuid, jsonb, text, timestamptz) FROM PUBLIC, anon, authenticated;

-- 4) Consulta del total con cupón (anónima) ------------------------------------------
CREATE OR REPLACE FUNCTION public.quote_store_order(p_slug text, p_items jsonb, p_coupon_code text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
SET row_security TO 'off'
AS $function$
DECLARE
  v_business uuid;
  v_cart     jsonb;
BEGIN
  SELECT s.user_id INTO v_business
  FROM public.business_settings AS s
  WHERE s.catalog_enabled = true AND s.store_enabled = true
    AND lower(s.catalog_slug) = lower(btrim(p_slug))
    AND private.store_plan_active(s.user_id);
  IF v_business IS NULL THEN
    RAISE EXCEPTION 'Esta tienda no está disponible' USING ERRCODE = 'P0001';
  END IF;

  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Producto o cantidad inválidos' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 50 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS i(value)
    WHERE jsonb_typeof(i.value) IS DISTINCT FROM 'object'
       OR COALESCE(i.value ->> 'product_id', '') !~ '^[0-9]{1,18}$'
       OR COALESCE(i.value ->> 'quantity', '')   !~ '^[0-9]{1,6}([.][0-9]{1,3})?$'
  ) THEN
    RAISE EXCEPTION 'Producto o cantidad inválidos' USING ERRCODE = '22023';
  END IF;

  v_cart := private.price_store_cart(v_business, p_items, p_coupon_code, now());
  RETURN jsonb_build_object(
    'totals', v_cart -> 'totals',
    'coupon', CASE WHEN jsonb_typeof(v_cart -> 'coupon') = 'object' THEN (v_cart -> 'coupon') - 'id' END,
    'coupon_error', v_cart -> 'coupon_error');
END;
$function$;
REVOKE ALL ON FUNCTION public.quote_store_order(text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.quote_store_order(text, jsonb, text) TO anon, authenticated;

-- 5) Importe neto al aceptar, en el seguimiento y en estadísticas ----------------------
-- Parches de una línea sobre la definición VIVA; si algo cambió, se detiene sin tocar nada.
DO $patch$
DECLARE
  v_t   record;
  v_def text;
  v_sig text := '';
  v_n   integer;
BEGIN
  FOR v_t IN
    SELECT * FROM (VALUES
      (1, 'public.accept_store_order(uuid, date)', 3,
          'SUM(quantity * unit_price)',
          'SUM(quantity * unit_price - discount)'),
      -- Precio neto por unidad: sin cupón queda el mismo valor de siempre.
      (2, 'public.accept_store_order(uuid, date)', 1,
          'SELECT product_id, quantity, unit_price',
          'SELECT product_id, quantity, CASE WHEN discount = 0 THEN unit_price'
          || ' ELSE GREATEST((quantity * unit_price - discount) / quantity, 0) END AS unit_price'),
      (3, 'public.accept_store_order(uuid, date)', 1,
          '|| COALESCE(v_pay_details, ''{}''::jsonb)',
          '|| COALESCE(v_pay_details, ''{}''::jsonb) || COALESCE((SELECT jsonb_build_object(''coupon'','
          || ' jsonb_build_object(''code'', co.coupon_code, ''discount'', SUM(ci.discount)))'
          || ' FROM public.catalog_orders AS co JOIN public.catalog_order_items AS ci ON ci.order_id = co.id'
          || ' WHERE co.id = p_order_id AND ci.currency = v_cur.currency AND co.coupon_code IS NOT NULL'
          || ' GROUP BY co.coupon_code HAVING SUM(ci.discount) > 0), ''{}''::jsonb)'),
      (4, 'public.get_store_order(text)', 1,
          '''unit_price'', i.unit_price,',
          '''unit_price'', i.unit_price, ''list_price'', i.list_price, ''discount'', i.discount,'),
      (5, 'public.get_store_order(text)', 1,
          '''payment_method'', v_order.payment_method,',
          '''payment_method'', v_order.payment_method, ''coupon_code'', v_order.coupon_code,'),
      (6, 'public.get_store_orders_for_stats(timestamp with time zone)', 1,
          '''unit_price'', i.unit_price,',
          '''unit_price'', i.unit_price, ''discount'', i.discount,')
    ) AS t(ord, sig, times, old, new) ORDER BY ord
  LOOP
    v_def := pg_get_functiondef(v_t.sig::regprocedure);
    CONTINUE WHEN position(v_t.new IN v_def) > 0; -- ya parcheada
    v_n := (length(v_def) - length(replace(v_def, v_t.old, ''))) / length(v_t.old);
    IF v_n <> v_t.times THEN
      RAISE EXCEPTION '% cambió: «%» aparece % veces y se esperaban %', v_t.sig, v_t.old, v_n, v_t.times;
    END IF;
    EXECUTE replace(v_def, v_t.old, v_t.new);
  END LOOP;
END
$patch$;

-- 6) get_store y submit_public_catalog_order: componer sobre la versión VIVA (ya con el candado).
--    Se normaliza \r\n a \n para anclar sobre líneas enteras; cada parche se detiene si no encuentra
--    su ancla (la función cambió). Idempotente: si ya está el parche, no hace nada.

-- Compara {moneda: importe} del servidor con el del cliente (tolerancia 1 centavo).
-- Un esperado nulo o mal formado = no comprobar (una página vieja funciona como antes).
CREATE OR REPLACE FUNCTION private.store_totals_match(p_server jsonb, p_client jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT p_client IS NULL
    OR jsonb_typeof(p_client) <> 'object'
    OR NOT EXISTS (
      SELECT 1
      FROM (
        SELECT k FROM jsonb_object_keys(COALESCE(p_server, '{}'::jsonb)) AS k
        UNION
        SELECT k FROM jsonb_object_keys(p_client) AS k
      ) AS keys
      WHERE abs(COALESCE((p_server ->> k)::numeric, 0) - COALESCE((p_client ->> k)::numeric, 0)) > 0.01
    );
$function$;
REVOKE ALL ON FUNCTION private.store_totals_match(jsonb, jsonb) FROM PUBLIC, anon, authenticated;

-- 6a) get_store: precio de oferta, precio normal tachado, fin de la oferta y banderas de la tienda.
DO $get_store$
DECLARE d text;
BEGIN
  d := replace(pg_get_functiondef('public.get_store(text)'::regprocedure), E'\r\n', E'\n');
  IF position('offers_enabled' IN d) > 0 THEN RETURN; END IF;

  IF position(E'''unit_price'',    COALESCE(p.unit_price, 0),' IN d) = 0 THEN
    RAISE EXCEPTION 'get_store cambió: ancla de precio';
  END IF;
  d := replace(d,
    E'''unit_price'',    COALESCE(p.unit_price, 0),',
    E'''unit_price'',    COALESCE(off.offer_price, round(COALESCE(p.unit_price, 0), 2)),\n'
    || E'          ''list_price'',    CASE WHEN off.offer_price IS NOT NULL THEN round(p.unit_price, 2) END,\n'
    || E'          ''offer_ends_on'', off.ends_on,');

  IF position(E') AS av\n' IN d) = 0 THEN RAISE EXCEPTION 'get_store cambió: ancla av'; END IF;
  d := replace(d, E') AS av\n',
    E') AS av\n'
    || E'      LEFT JOIN LATERAL (\n'
    || E'        SELECT so.offer_price, so.ends_on FROM public.store_offers AS so\n'
    || E'        WHERE so.user_id = p.user_id AND so.product_id = p.id\n'
    || E'          AND (now() AT TIME ZONE ''America/Havana'')::date BETWEEN so.starts_on AND so.ends_on\n'
    || E'          AND so.offer_price < round(COALESCE(p.unit_price, 0), 2)\n'
    || E'      ) AS off ON true\n');

  IF position(E'  SELECT jsonb_build_object(\n' IN d) = 0 THEN RAISE EXCEPTION 'get_store cambió: ancla build'; END IF;
  d := replace(d, E'  SELECT jsonb_build_object(\n',
    E'  SELECT jsonb_build_object(\n'
    || E'    ''offers_enabled'', true,\n'
    || E'    ''accepts_coupons'', EXISTS (SELECT 1 FROM public.store_coupons AS c\n'
    || E'      WHERE c.user_id = settings.user_id AND c.is_active = true\n'
    || E'        AND c.ends_on >= (now() AT TIME ZONE ''America/Havana'')::date\n'
    || E'        AND (c.max_uses IS NULL OR c.max_uses > (SELECT count(*) FROM public.catalog_orders AS co\n'
    || E'          WHERE co.coupon_id = c.id AND co.status <> ''rejected''))),\n');

  EXECUTE d;
END
$get_store$;

-- 6b) submit_public_catalog_order: cupón y «lo que vio el comprador». Firma nueva (+2 args); se
--     elimina la de 12 en la misma transacción y se vuelve a conceder a anon/authenticated.
DO $submit$
DECLARE
  d text;
  sig12 text := 'public.submit_public_catalog_order(text,text,text,text,jsonb,text,text,text,bigint,text,text,jsonb)';
  sig14 text := 'public.submit_public_catalog_order(text,text,text,text,jsonb,text,text,text,bigint,text,text,jsonb,text,jsonb)';
BEGIN
  IF to_regprocedure(sig14) IS NOT NULL THEN RETURN; END IF;
  d := replace(pg_get_functiondef(sig12::regprocedure), E'\r\n', E'\n');

  -- Firma: dos parámetros nuevos al final.
  IF position('p_payments jsonb DEFAULT NULL::jsonb)' IN d) = 0 THEN RAISE EXCEPTION 'submit cambió: firma'; END IF;
  d := replace(d, 'p_payments jsonb DEFAULT NULL::jsonb)',
    'p_payments jsonb DEFAULT NULL::jsonb, p_coupon_code text DEFAULT NULL::text, p_expected_totals jsonb DEFAULT NULL::jsonb)');

  -- Variables.
  IF position('v_proof_url text := NULL; v_payments jsonb := NULL; v_cart_cur text[]; v_pay record;' IN d) = 0 THEN
    RAISE EXCEPTION 'submit cambió: declaraciones'; END IF;
  d := replace(d, 'v_proof_url text := NULL; v_payments jsonb := NULL; v_cart_cur text[]; v_pay record;',
    E'v_proof_url text := NULL; v_payments jsonb := NULL; v_cart_cur text[]; v_pay record;\n'
    || '  v_cart jsonb; v_coupon_id bigint := NULL; v_ccode text := NULL; v_at timestamptz := now();');

  -- Cupón: se bloquea su fila ANTES que los productos (orden de locks) y se corta si está agotado.
  IF position(E'  FOR v_item IN\n' IN d) = 0 THEN RAISE EXCEPTION 'submit cambió: loop de reserva'; END IF;
  d := replace(d, E'  FOR v_item IN\n',
    E'  IF p_coupon_code IS NOT NULL AND btrim(p_coupon_code) <> '''' THEN\n'
    || E'    v_ccode := upper(regexp_replace(p_coupon_code, ''\\s'', '''', ''g''));\n'
    || E'    PERFORM 1 FROM public.store_coupons AS c\n'
    || E'      WHERE c.user_id = v_business_id AND c.code = v_ccode FOR UPDATE;\n'
    || E'    IF EXISTS (\n'
    || E'      SELECT 1 FROM public.store_coupons AS c\n'
    || E'      WHERE c.user_id = v_business_id AND c.code = v_ccode\n'
    || E'        AND c.is_active = true AND c.ends_on >= (v_at AT TIME ZONE ''America/Havana'')::date\n'
    || E'        AND c.max_uses IS NOT NULL\n'
    || E'        AND c.max_uses <= (SELECT count(*) FROM public.catalog_orders AS co\n'
    || E'                           WHERE co.coupon_id = c.id AND co.status <> ''rejected'')\n'
    || E'    ) THEN\n'
    || E'      RAISE EXCEPTION ''Este cupón ya se agotó. Si ya pagaste, escríbenos.'' USING ERRCODE = ''P0001'';\n'
    || E'    END IF;\n'
    || E'  END IF;\n\n'
    || E'  FOR v_item IN\n');

  -- Cálculo único en el servidor; el total del cliente es solo comprobación («lo que vio»).
  IF position('  PERFORM pg_advisory_xact_lock(hashtext(''catalog_order_number:'' || v_business_id::text));' IN d) = 0 THEN
    RAISE EXCEPTION 'submit cambió: advisory lock'; END IF;
  d := replace(d, '  PERFORM pg_advisory_xact_lock(hashtext(''catalog_order_number:'' || v_business_id::text));',
    E'  v_cart := private.price_store_cart(v_business_id, p_items, v_ccode, v_at);\n'
    || E'  IF NOT private.store_totals_match(v_cart -> ''totals'', p_expected_totals) THEN\n'
    || E'    -- Oferta o cupón que venció mientras pagaba: se respeta lo visto si cuadra «hace 2 horas».\n'
    || E'    v_cart := private.price_store_cart(v_business_id, p_items, v_ccode, v_at - interval ''2 hours'');\n'
    || E'    IF NOT private.store_totals_match(v_cart -> ''totals'', p_expected_totals) THEN\n'
    || E'      RAISE EXCEPTION ''Los precios cambiaron mientras comprabas. Revisa el total.'' USING ERRCODE = ''P0001'';\n'
    || E'    END IF;\n'
    || E'  END IF;\n'
    || E'  IF jsonb_typeof(v_cart -> ''coupon'') = ''object'' THEN\n'
    || E'    v_coupon_id := (v_cart -> ''coupon'' ->> ''id'')::bigint;\n'
    || E'  ELSE\n'
    || E'    v_ccode := NULL;\n'
    || E'  END IF;\n\n'
    || '  PERFORM pg_advisory_xact_lock(hashtext(''catalog_order_number:'' || v_business_id::text));');

  -- Guardar el cupón en el pedido.
  IF position('    payment_method, payment_proof_url, payments)' IN d) = 0 THEN RAISE EXCEPTION 'submit cambió: columnas pedido'; END IF;
  d := replace(d, '    payment_method, payment_proof_url, payments)',
    '    payment_method, payment_proof_url, payments, coupon_id, coupon_code)');
  IF position('    v_payment_method, v_proof_url, v_payments)' IN d) = 0 THEN RAISE EXCEPTION 'submit cambió: valores pedido'; END IF;
  d := replace(d, '    v_payment_method, v_proof_url, v_payments)',
    '    v_payment_method, v_proof_url, v_payments, v_coupon_id, v_ccode)');

  -- Líneas del pedido desde el cálculo del servidor (precio de oferta, precio normal y descuento).
  IF position(
    E'  INSERT INTO public.catalog_order_items (\n'
    || E'    order_id, product_id, product_name, category,\n'
    || E'    quantity, unit_price, currency, stock_unit\n'
    || E'  )\n'
    || E'  SELECT\n'
    || E'    v_order_id, p.id, p.name, p.category,\n'
    || E'    (i.value ->> ''quantity'')::numeric,\n'
    || E'    COALESCE(p.unit_price, 0),\n'
    || E'    COALESCE(p.currency, ''USD''),\n'
    || E'    COALESCE(p.stock_unit, ''unit'')\n'
    || E'  FROM jsonb_array_elements(p_items) AS i(value)\n'
    || E'  JOIN public.products AS p\n'
    || E'    ON p.id = (i.value ->> ''product_id'')::bigint\n'
    || E'   AND p.user_id = v_business_id\n'
    || E'   AND p.is_for_sale = true\n'
    || E'   AND p.sale_channel IN (''all'',''store'');'
    IN d) = 0 THEN RAISE EXCEPTION 'submit cambió: insert de líneas'; END IF;
  d := replace(d,
    E'  INSERT INTO public.catalog_order_items (\n'
    || E'    order_id, product_id, product_name, category,\n'
    || E'    quantity, unit_price, currency, stock_unit\n'
    || E'  )\n'
    || E'  SELECT\n'
    || E'    v_order_id, p.id, p.name, p.category,\n'
    || E'    (i.value ->> ''quantity'')::numeric,\n'
    || E'    COALESCE(p.unit_price, 0),\n'
    || E'    COALESCE(p.currency, ''USD''),\n'
    || E'    COALESCE(p.stock_unit, ''unit'')\n'
    || E'  FROM jsonb_array_elements(p_items) AS i(value)\n'
    || E'  JOIN public.products AS p\n'
    || E'    ON p.id = (i.value ->> ''product_id'')::bigint\n'
    || E'   AND p.user_id = v_business_id\n'
    || E'   AND p.is_for_sale = true\n'
    || E'   AND p.sale_channel IN (''all'',''store'');',
    E'  INSERT INTO public.catalog_order_items (\n'
    || E'    order_id, product_id, product_name, category,\n'
    || E'    quantity, unit_price, currency, stock_unit, list_price, discount\n'
    || E'  )\n'
    || E'  SELECT\n'
    || E'    v_order_id, p.id, p.name, p.category,\n'
    || E'    (l.value ->> ''quantity'')::numeric,\n'
    || E'    (l.value ->> ''unit_price'')::numeric,\n'
    || E'    (l.value ->> ''currency''),\n'
    || E'    COALESCE(p.stock_unit, ''unit''),\n'
    || E'    (l.value ->> ''list_price'')::numeric,\n'
    || E'    COALESCE((l.value ->> ''discount'')::numeric, 0)\n'
    || E'  FROM jsonb_array_elements(v_cart -> ''lines'') AS l(value)\n'
    || E'  JOIN public.products AS p\n'
    || E'    ON p.id = (l.value ->> ''product_id'')::bigint\n'
    || E'   AND p.user_id = v_business_id;');

  EXECUTE d;
  EXECUTE 'DROP FUNCTION ' || sig12;
  EXECUTE 'REVOKE ALL ON FUNCTION ' || sig14 || ' FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION ' || sig14 || ' TO anon, authenticated';
END
$submit$;
