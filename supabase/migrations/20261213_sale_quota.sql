-- ============================================================
-- Cupo de venta al cliente (Mostrador + tienda web) — Fase E
-- Fecha: 2026-12-12
-- ============================================================
-- PROBLEMA (Roberto). De 20 cajas de aceite solo se quieren ofrecer 8 a los
-- clientes; el resto queda para consumo interno o venta posterior. Hoy tienda y
-- Mostrador ofrecen TODO products.stock.
--
-- DECISIÓN (Roberto, 2026-12-12): cantidad FIJA y COMPARTIDA. Mostrador y tienda
-- web ven lo mismo y descuentan del MISMO cupo.
--
-- MODELO.
--   products.sale_quota  numeric NULL  (>= 0)
--     · NULL = sin cupo definido → se ofrece todo el stock (retrocompatible:
--       ningún producto existente cambia hasta que el titular defina un cupo).
--     · n    = unidades del stock ofrecidas a clientes (lo que QUEDA apartado).
--   ofrecido(producto) = LEAST(stock, sale_quota)   [private.product_sellable_qty]
--   · Tienda pública: disponible = ofrecido − pedidos pendientes (reserva ya
--     existente); get_store y submit_public_catalog_order lo usan.
--   · Mostrador: pos_get_context devuelve `stock` = ofrecido (el cliente del
--     Mostrador no cambia) y register_counter_sale valida y descuenta del cupo.
--   · accept_store_order valida y descuenta del cupo ADEMÁS de products.stock,
--     en la misma transacción (FOR UPDATE ya existente) → atómico; la
--     idempotencia por estado del pedido no cambia.
--   · El cupo efectivo nunca excede el stock real: si el stock baja por otra
--     vía (mermas, ajustes, ventas de Finanzas), LEAST(stock, cupo) lo recorta
--     solo, SIN reescribir el valor guardado.
--   · Reponer stock NO sube el cupo: el titular lo sube a mano.
--   · Cupo 0 → "Agotado" para clientes aunque haya stock interno.
--
-- FUERA DE ALCANCE (decisión de simplicidad, documentada):
--   · register_sale (venta manual de Finanzas) y reverse_sale NO tocan el cupo:
--     el stock baja/sube y LEAST(stock, cupo) mantiene la coherencia; si se
--     revierte una venta, el titular ajusta el cupo a mano.
--   · register_counter_sale no descuenta los pedidos web PENDIENTES (igual que
--     antes con el stock): si el Mostrador consume el cupo, aceptar el pedido
--     pendiente fallará con «Cupo de venta insuficiente» y el titular decide.
--
-- AVISO. Al agotarse el cupo por una venta (de >0 a 0 con stock restante) se
-- crea un aviso 'stock_low' (reusa private.push_notification; si el centro de
-- notificaciones no está instalado, se omite sin error).
-- Idempotente: se puede aplicar más de una vez.
-- ORDEN DE DESPLIEGUE: aplicar ESTA migración ANTES de publicar el frontend
-- (el formulario de producto envía la columna sale_quota).
-- ============================================================

BEGIN;

-- ── 1. Columna ────────────────────────────────────────────────────────────
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS sale_quota numeric;

DO $do$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'products_sale_quota_nonneg'
      AND conrelid = 'public.products'::regclass
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_sale_quota_nonneg
      CHECK (sale_quota IS NULL OR sale_quota >= 0);
  END IF;
END
$do$;

COMMENT ON COLUMN public.products.sale_quota IS
  'Unidades del stock ofrecidas a clientes (Mostrador y tienda web comparten el cupo). NULL = sin cupo: se ofrece todo el stock. Ofrecido = LEAST(stock, sale_quota).';

-- ── 2. Cantidad ofrecida a clientes ───────────────────────────────────────
CREATE SCHEMA IF NOT EXISTS private;

CREATE OR REPLACE FUNCTION private.product_sellable_qty(p_stock numeric, p_quota numeric)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT GREATEST(
    CASE WHEN p_quota IS NULL THEN COALESCE(p_stock, 0)
         ELSE LEAST(COALESCE(p_stock, 0), p_quota) END,
    0);
$$;

REVOKE ALL ON FUNCTION private.product_sellable_qty(numeric, numeric) FROM PUBLIC, anon, authenticated;

-- ── 3. get_store: disponible = ofrecido − pendientes ──────────────────────
-- Cuerpo idéntico al de producción (20261209_tienda_reserva_stock.sql); cambia
-- SOLO el cálculo de disponibilidad.
CREATE OR REPLACE FUNCTION public.get_store(p_slug text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT jsonb_build_object(
    'slug',              settings.catalog_slug,
    'business_name',     COALESCE(
                           NULLIF(btrim(settings.store_name), ''),
                           NULLIF(btrim(settings.company ->> 'tradeName'), ''),
                           'Tienda'
                         ),
    'logo_url',          NULLIF(btrim(settings.company ->> 'logoUrl'), ''),
    'store_enabled',     settings.store_enabled,
    'store_color',       settings.store_color,
    'store_banner_url',  settings.store_banner_url,
    'store_tagline',     settings.store_tagline,
    'store_ticker',      settings.store_ticker,
    'store_whatsapp',    settings.store_whatsapp,
    'store_address',     settings.store_address,
    'store_phone',       settings.store_phone,
    'store_email',       settings.store_email,
    'store_hours',       settings.store_hours,
    'store_instagram',   settings.store_instagram,
    'store_facebook',    settings.store_facebook,
    'delivery_pickup',   COALESCE(settings.delivery_pickup, true),
    'delivery_shipping', COALESCE(settings.delivery_shipping, false),
    'store_lat',         settings.store_lat,
    'store_lng',         settings.store_lng,
    'delivery_zones',    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id',        z.id::text,
          'municipio', z.municipio,
          'zona',      z.zona,
          'fee',       z.fee,
          'currency',  z.currency
        )
        ORDER BY lower(z.municipio), lower(z.zona), z.id
      )
      FROM public.delivery_zones AS z
      WHERE z.user_id = settings.user_id
        AND z.active = true
    ), '[]'::jsonb),
    'products',          COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id',            p.id::text,
          'name',          p.name,
          'category',      p.category,
          'description',   p.description,
          'unit_price',    COALESCE(p.unit_price, 0),
          'currency',      COALESCE(p.currency, 'USD'),
          'stock_unit',    COALESCE(p.stock_unit, 'unit'),
          'image_url',     p.image_url,
          'sold_out',      (av.qty <= 0),
          'low_stock_qty', CASE
                             WHEN av.qty > 0
                              AND av.qty <= COALESCE(p.min_stock, 5)
                             THEN av.qty
                             ELSE NULL
                           END,
          'max_qty',       LEAST(av.qty, 99)
        )
        ORDER BY lower(p.name), p.id
      )
      FROM public.products AS p
      CROSS JOIN LATERAL (
        SELECT GREATEST(
                 private.product_sellable_qty(p.stock, p.sale_quota) - private.product_reserved_qty(p.user_id, p.id),
                 0
               ) AS qty
      ) AS av
      WHERE p.user_id = settings.user_id
        AND p.is_for_sale = true
    ), '[]'::jsonb)
  )
  FROM public.business_settings AS settings
  WHERE settings.catalog_enabled = true
    AND settings.store_enabled = true
    AND lower(settings.catalog_slug) = lower(btrim(p_slug));
$$;

-- ── 4. submit_public_catalog_order: valida contra el cupo ─────────────────
-- Cuerpo idéntico al de producción; cambia SOLO la lectura del stock.
CREATE OR REPLACE FUNCTION public.submit_public_catalog_order(
  p_slug             text,
  p_customer_name    text,
  p_customer_contact text,
  p_notes            text,
  p_items            jsonb,
  p_source           text DEFAULT 'catalogo',
  p_delivery_method  text DEFAULT 'pickup',
  p_delivery_address text DEFAULT NULL,
  p_delivery_zone_id bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
DECLARE
  v_business_id    uuid;
  v_order_id       uuid;
  v_order_number   integer;
  v_item           record;
  v_product_name   text;
  v_stock          numeric;
  v_reserved       numeric;
  v_available      numeric;
  v_inserted       integer;
  v_customer_name    text := btrim(COALESCE(p_customer_name, ''));
  v_customer_contact text := btrim(COALESCE(p_customer_contact, ''));
  v_notes            text := NULLIF(btrim(COALESCE(p_notes, '')), '');
  v_source           text := CASE WHEN p_source IN ('catalogo','tienda') THEN p_source ELSE 'catalogo' END;
  v_delivery_method  text := CASE WHEN p_delivery_method IN ('pickup','shipping') THEN p_delivery_method ELSE 'pickup' END;
  v_delivery_address text := NULLIF(btrim(COALESCE(p_delivery_address, '')), '');
  v_zone_owner       uuid;
  v_zone_active      boolean;
  v_zone_id          bigint := NULL;
  v_zone_label       text;
  v_shipping_fee     numeric;
  v_shipping_currency text;
BEGIN
  IF p_slug IS NULL OR length(btrim(p_slug)) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Catálogo no disponible' USING ERRCODE = 'P0001';
  END IF;

  SELECT settings.user_id
  INTO v_business_id
  FROM public.business_settings AS settings
  WHERE settings.catalog_enabled = true
    AND lower(settings.catalog_slug) = lower(btrim(p_slug));

  IF v_business_id IS NULL THEN
    RAISE EXCEPTION 'Catálogo no disponible' USING ERRCODE = 'P0001';
  END IF;

  IF length(v_customer_name) NOT BETWEEN 1 AND 120
    OR length(v_customer_contact) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Indica tu nombre y un teléfono o correo válido' USING ERRCODE = '22023';
  END IF;

  IF length(COALESCE(v_notes, '')) > 1000 THEN
    RAISE EXCEPTION 'La nota no puede superar 1000 caracteres' USING ERRCODE = '22023';
  END IF;

  IF v_delivery_method = 'shipping' AND v_delivery_address IS NULL THEN
    RAISE EXCEPTION 'Indica la dirección de entrega' USING ERRCODE = '22023';
  END IF;

  IF length(COALESCE(v_delivery_address, '')) > 300 THEN
    RAISE EXCEPTION 'La dirección no puede superar 300 caracteres' USING ERRCODE = '22023';
  END IF;

  -- Resolver la zona de entrega (solo shipping): la tarifa se RE-LEE aquí,
  -- nunca se toma del cliente.
  IF v_delivery_method = 'shipping' AND p_delivery_zone_id IS NOT NULL THEN
    SELECT z.user_id, z.active, z.municipio || ' — ' || z.zona, z.fee, z.currency
      INTO v_zone_owner, v_zone_active, v_zone_label, v_shipping_fee, v_shipping_currency
    FROM public.delivery_zones AS z
    WHERE z.id = p_delivery_zone_id;

    IF FOUND AND v_zone_owner <> v_business_id THEN
      RAISE EXCEPTION 'Zona de entrega no válida' USING ERRCODE = 'P0001';
    END IF;

    IF FOUND AND v_zone_active IS TRUE THEN
      v_zone_id := p_delivery_zone_id;
    ELSE
      -- Zona propia inactiva/borrada entre la carga y el envío: no bloquear.
      v_zone_label := NULL; v_shipping_fee := NULL; v_shipping_currency := NULL; v_zone_id := NULL;
    END IF;
  END IF;

  -- ── Productos: validar el FORMATO completo antes de castear nada ────────
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'La solicitud debe incluir productos' USING ERRCODE = '22023';
  END IF;

  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'La solicitud debe incluir entre 1 y 50 productos' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS i(value)
    WHERE jsonb_typeof(i.value) IS DISTINCT FROM 'object'
       OR COALESCE(i.value ->> 'product_id', '') !~ '^[0-9]{1,18}$'
       OR COALESCE(i.value ->> 'quantity', '')   !~ '^[0-9]+([.][0-9]{1,3})?$'
  ) THEN
    RAISE EXCEPTION 'Producto o cantidad inválidos' USING ERRCODE = '22023';
  END IF;

  -- Con el formato ya validado, el cast es seguro (sentencias separadas).
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS i(value)
    WHERE (i.value ->> 'quantity')::numeric <= 0
       OR (i.value ->> 'quantity')::numeric > 999999
  ) THEN
    RAISE EXCEPTION 'La cantidad solicitada no es válida' USING ERRCODE = '22023';
  END IF;

  -- Duplicados por id numérico ("7" y "007" son el mismo producto).
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS i(value)
    GROUP BY (i.value ->> 'product_id')::bigint
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'La solicitud contiene productos repetidos' USING ERRCODE = '22023';
  END IF;

  -- ── Reserva: bloquear cada producto (orden por id → sin interbloqueos) y
  --    validar la cantidad contra el DISPONIBLE = stock − pendientes. ──────
  -- El FOR UPDATE serializa pedidos simultáneos del mismo producto; la suma
  -- de pendientes va INLINE (sentencia nueva ⇒ snapshot fresco en READ
  -- COMMITTED, ve lo que el pedido anterior acaba de confirmar).
  FOR v_item IN
    SELECT (i.value ->> 'product_id')::bigint AS product_id,
           (i.value ->> 'quantity')::numeric  AS quantity
    FROM jsonb_array_elements(p_items) AS i(value)
    ORDER BY product_id
  LOOP
    SELECT p.name, private.product_sellable_qty(p.stock, p.sale_quota)
      INTO v_product_name, v_stock
    FROM public.products AS p
    WHERE p.id = v_item.product_id
      AND p.user_id = v_business_id
      AND p.is_for_sale = true
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Uno de los productos ya no está disponible' USING ERRCODE = 'P0001';
    END IF;

    SELECT COALESCE(SUM(oi.quantity), 0)
      INTO v_reserved
    FROM public.catalog_order_items AS oi
    JOIN public.catalog_orders AS o ON o.id = oi.order_id
    WHERE oi.product_id = v_item.product_id
      AND o.business_id = v_business_id
      AND o.status = 'pending';

    v_available := GREATEST(v_stock - v_reserved, 0);

    IF v_item.quantity > v_available THEN
      IF v_available <= 0 THEN
        RAISE EXCEPTION 'Ya no quedan unidades disponibles de "%".', v_product_name
          USING ERRCODE = 'P0001';
      END IF;
      RAISE EXCEPTION 'Solo quedan % disponibles de "%". Ajusta la cantidad.',
        trim_scale(v_available)::text, v_product_name
        USING ERRCODE = 'P0001';
    END IF;
  END LOOP;

  -- ── Crear el pedido (los productos siguen bloqueados hasta el COMMIT) ───
  -- Asignación atómica del número consecutivo por negocio.
  PERFORM pg_advisory_xact_lock(hashtext('catalog_order_number:' || v_business_id::text));
  SELECT COALESCE(MAX(order_number), 0) + 1
  INTO v_order_number
  FROM public.catalog_orders
  WHERE business_id = v_business_id;

  INSERT INTO public.catalog_orders (
    business_id, customer_name, customer_contact, notes, source, order_number,
    delivery_method, delivery_address,
    delivery_zone_label, shipping_fee, shipping_currency, delivery_zone_id
  )
  VALUES (
    v_business_id, v_customer_name, v_customer_contact, v_notes, v_source, v_order_number,
    v_delivery_method, v_delivery_address,
    v_zone_label, v_shipping_fee, v_shipping_currency, v_zone_id
  )
  RETURNING id INTO v_order_id;

  INSERT INTO public.catalog_order_items (
    order_id, product_id, product_name, category,
    quantity, unit_price, currency, stock_unit
  )
  SELECT
    v_order_id, p.id, p.name, p.category,
    (i.value ->> 'quantity')::numeric,
    COALESCE(p.unit_price, 0),
    COALESCE(p.currency, 'USD'),
    COALESCE(p.stock_unit, 'unit')
  FROM jsonb_array_elements(p_items) AS i(value)
  JOIN public.products AS p
    ON p.id = (i.value ->> 'product_id')::bigint
   AND p.user_id = v_business_id
   AND p.is_for_sale = true;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted <> jsonb_array_length(p_items) THEN
    -- No debería ocurrir (las filas están bloqueadas); todo o nada.
    RAISE EXCEPTION 'Uno de los productos ya no está disponible' USING ERRCODE = 'P0001';
  END IF;

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'status', 'pending',
    'source', v_source,
    'shipping_fee', v_shipping_fee,
    'shipping_currency', v_shipping_currency,
    'delivery_zone_label', v_zone_label
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_public_catalog_order(text,text,text,text,jsonb,text,text,text,bigint)
  TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_store(text) TO anon, authenticated;

-- ── 5. accept_store_order: valida y descuenta del cupo ────────────────────
CREATE OR REPLACE FUNCTION public.accept_store_order(
  p_order_id uuid,
  p_local_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
DECLARE
  v_business     uuid;
  v_status       text;
  v_order_number integer;
  v_cfg          jsonb;
  v_cur          record;
  v_it           record;
  v_tx_id        bigint;
  v_account_id   bigint;
  v_avg          numeric;
  v_stock        numeric;
  v_quota        numeric;
  v_is_sale      boolean;
  v_pname        text;
  v_date         date;
  v_summary      text;
  v_items_json   jsonb;
  v_desc         text;
  v_results      jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Se requiere iniciar sesión' USING ERRCODE = '42501';
  END IF;

  -- Fecha del hecho: la local del titular; si no viene, el día local de Cuba.
  v_date := COALESCE(p_local_date, (now() AT TIME ZONE 'America/Havana')::date);

  -- Bloquea el pedido: solo el titular, y lo procesa una sola vez.
  SELECT business_id, status, order_number
    INTO v_business, v_status, v_order_number
  FROM public.catalog_orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND OR v_business <> auth.uid() THEN
    RAISE EXCEPTION 'Pedido no encontrado' USING ERRCODE = 'P0002';
  END IF;

  -- Idempotente: si ya no está pendiente, devolvemos sin re-registrar.
  IF v_status <> 'pending' THEN
    RETURN jsonb_build_object('order_id', p_order_id, 'status', v_status, 'idempotent', true);
  END IF;

  SELECT store_income_accounts INTO v_cfg
  FROM public.business_settings
  WHERE user_id = v_business;

  -- Pre-bloqueo y validación de stock (orden estable por product_id).
  FOR v_it IN
    SELECT oi.product_id, SUM(oi.quantity) AS qty
    FROM public.catalog_order_items oi
    WHERE oi.order_id = p_order_id
    GROUP BY oi.product_id
    ORDER BY oi.product_id
  LOOP
    SELECT stock, sale_quota, is_for_sale, name
      INTO v_stock, v_quota, v_is_sale, v_pname
    FROM public.products
    WHERE id = v_it.product_id AND user_id = v_business
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Un producto del pedido ya no existe' USING ERRCODE = 'P0002';
    END IF;
    IF NOT v_is_sale THEN
      RAISE EXCEPTION 'El producto "%" ya no está a la venta', v_pname USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(v_stock, 0) < v_it.qty THEN
      RAISE EXCEPTION 'Stock insuficiente de "%" para aceptar el pedido', v_pname USING ERRCODE = '23514';
    END IF;
    -- Cupo de venta al cliente: se valida y descuenta junto con el stock.
    IF v_quota IS NOT NULL AND v_quota < v_it.qty THEN
      RAISE EXCEPTION 'Cupo de venta insuficiente de "%": quedan % para clientes y el pedido pide %',
        v_pname, trim_scale(v_quota)::text, trim_scale(v_it.qty)::text USING ERRCODE = '23514';
    END IF;
  END LOOP;

  -- Un ingreso por moneda (no mezcla CUP y USD).
  FOR v_cur IN
    SELECT currency, SUM(quantity * unit_price) AS amount
    FROM public.catalog_order_items
    WHERE order_id = p_order_id
    GROUP BY currency
  LOOP
    -- Caja configurada para la moneda (opción B), validada.
    v_account_id := NULLIF(v_cfg ->> v_cur.currency, '')::bigint;
    IF v_account_id IS NOT NULL THEN
      PERFORM 1 FROM public.accounts a
      WHERE a.id = v_account_id
        AND a.user_id = v_business
        AND a.is_active = true
        AND a.currency_code = v_cur.currency;
      IF NOT FOUND THEN
        v_account_id := NULL;
      END IF;
    END IF;
    -- Fallback: 'Efectivo {moneda}' activa.
    IF v_account_id IS NULL THEN
      SELECT a.id INTO v_account_id
      FROM public.accounts a
      WHERE a.user_id = v_business
        AND a.currency_code = v_cur.currency
        AND a.is_active = true
        AND a.name = 'Efectivo ' || v_cur.currency
      LIMIT 1;
    END IF;

    -- Resumen de ítems de esta moneda (nombre ×cantidad) + lista completa para details.
    SELECT
      string_agg(pr.name || ' ×' || trim(to_char(oi.quantity, 'FM999999990.######')), ', ' ORDER BY pr.name),
      jsonb_agg(
        jsonb_build_object('name', pr.name, 'qty', oi.quantity, 'unit_price', oi.unit_price)
        ORDER BY pr.name
      )
      INTO v_summary, v_items_json
    FROM public.catalog_order_items oi
    JOIN public.products pr ON pr.id = oi.product_id
    WHERE oi.order_id = p_order_id AND oi.currency = v_cur.currency;

    v_desc := 'Venta tienda #' || v_order_number;
    IF v_summary IS NOT NULL AND v_summary <> '' THEN
      v_desc := v_desc || ' · ' || left(v_summary, 160);
      IF char_length(v_summary) > 160 THEN
        v_desc := v_desc || '…';
      END IF;
    END IF;

    INSERT INTO public.transactions (
      user_id, date, amount, currency, category, description, type,
      status, due_date, paid_amount, account_id, details, client_uuid
    )
    VALUES (
      v_business, v_date, v_cur.amount, v_cur.currency, 'Ventas',
      v_desc, 'income',
      'paid', NULL, v_cur.amount, v_account_id,
      jsonb_build_object(
        'sale', true,
        'source', 'tienda',
        'catalog_order_id', p_order_id::text,
        'order_number', v_order_number,
        'items', COALESCE(v_items_json, '[]'::jsonb)
      ),
      md5(p_order_id::text || ':' || v_cur.currency)::uuid
    )
    RETURNING id INTO v_tx_id;

    -- Ítems de esta moneda: stock + movements + sale_items.
    FOR v_it IN
      SELECT product_id, quantity, unit_price
      FROM public.catalog_order_items
      WHERE order_id = p_order_id AND currency = v_cur.currency
    LOOP
      SELECT avg_cost INTO v_avg
      FROM public.products
      WHERE id = v_it.product_id AND user_id = v_business;

      UPDATE public.products
        SET stock = stock - v_it.quantity,
            sale_quota = CASE WHEN sale_quota IS NULL THEN NULL
                              ELSE GREATEST(sale_quota - v_it.quantity, 0) END,
            updated_at = now()
        WHERE id = v_it.product_id AND user_id = v_business;

      INSERT INTO public.movements (product_id, qty, type, user_id, unit_cost, transaction_id, moved_at)
      VALUES (v_it.product_id, v_it.quantity, 'out', v_business, v_avg, v_tx_id, now());

      INSERT INTO public.sale_items (user_id, transaction_id, product_id, qty, unit_price, unit_cost)
      VALUES (v_business, v_tx_id, v_it.product_id, v_it.quantity, v_it.unit_price, v_avg);
    END LOOP;

    v_results := v_results || jsonb_build_object(
      'currency', v_cur.currency,
      'amount', v_cur.amount,
      'transaction_id', v_tx_id,
      'account_id', v_account_id
    );
  END LOOP;

  UPDATE public.catalog_orders
    SET status = 'accepted', updated_at = now()
    WHERE id = p_order_id;

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'status', 'accepted',
    'transactions', v_results
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.accept_store_order(uuid, date) TO authenticated;

-- ── 6. register_counter_sale: valida y descuenta del cupo ─────────────────
-- Los productos ya se bloquean (FOR UPDATE, en orden por id) antes de validar:
-- dos cobros simultáneos no pueden consumir dos veces el mismo cupo.
CREATE OR REPLACE FUNCTION public.register_counter_sale(
  p_payload           jsonb,
  p_items             jsonb,
  p_account_overrides jsonb DEFAULT '{}'::jsonb,
  p_client_uuid       uuid  DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
DECLARE
  v_business    uuid := public.get_current_business_id();
  v_payload     jsonb := COALESCE(p_payload, '{}'::jsonb);
  v_overrides   jsonb := COALESCE(p_account_overrides, '{}'::jsonb);
  v_cfg         jsonb;
  v_cur         record;
  v_it          record;
  v_p           record;
  v_fx          record;
  v_tx_id       bigint;
  v_account_id  bigint;
  v_date        date;
  v_contact_id  bigint;
  v_method      text;
  v_label       text;
  v_note        text;
  v_folio       text;
  v_next        bigint;
  v_summary     text;
  v_items_json  jsonb;
  v_desc        text;
  v_received    numeric;
  v_existing    jsonb;
  v_results     jsonb := '[]'::jsonb;
  -- cobro en otra moneda
  v_pay_cur     text;
  v_pay_amt     numeric;
  v_cross       boolean := false;
  v_rate_pay    numeric;
  v_t_cup       numeric;
  v_a_cup       numeric;
  v_change      numeric;
  v_sales_by    jsonb := '{}'::jsonb;
  v_desired     jsonb := '{}'::jsonb;
  v_delta       numeric;
  v_fx_results  jsonb := '[]'::jsonb;
  v_cross_json  jsonb;
BEGIN
  IF v_business IS NULL THEN
    RAISE EXCEPTION 'Se requiere iniciar sesión' USING ERRCODE = '42501';
  END IF;
  IF NOT public.has_permission_secure(v_business, 'pos.use') THEN
    RAISE EXCEPTION 'No autorizado: requiere permiso pos.use' USING ERRCODE = '42501';
  END IF;
  IF p_client_uuid IS NULL THEN
    RAISE EXCEPTION 'Falta el identificador de la venta' USING ERRCODE = '22023';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'El ticket no tiene productos' USING ERRCODE = '22023';
  END IF;

  FOR v_it IN
    SELECT * FROM jsonb_to_recordset(p_items) AS x(product_id bigint, quantity numeric, unit_price numeric)
  LOOP
    IF v_it.product_id IS NULL OR v_it.quantity IS NULL OR v_it.quantity <= 0 THEN
      RAISE EXCEPTION 'Una línea del ticket no es válida' USING ERRCODE = '22023';
    END IF;
    IF v_it.unit_price IS NOT NULL AND v_it.unit_price < 0 THEN
      RAISE EXCEPTION 'El precio no puede ser negativo' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  v_date   := COALESCE(NULLIF(v_payload ->> 'local_date', '')::date, (now() AT TIME ZONE 'America/Havana')::date);
  v_method := CASE WHEN v_payload ->> 'payment_method' = 'other' THEN 'other' ELSE 'cash' END;
  v_label  := left(NULLIF(btrim(v_payload ->> 'payment_label'), ''), 60);
  v_note   := left(NULLIF(btrim(v_payload ->> 'note'), ''), 280);

  v_contact_id := NULLIF(v_payload ->> 'contact_id', '')::bigint;
  IF v_contact_id IS NOT NULL THEN
    PERFORM 1 FROM public.contacts c WHERE c.id = v_contact_id AND c.user_id = v_business;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'El cliente no existe en este negocio' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  PERFORM 1
  FROM public.products p
  WHERE p.user_id = v_business
    AND p.id IN (SELECT DISTINCT (e ->> 'product_id')::bigint FROM jsonb_array_elements(p_items) e)
  ORDER BY p.id
  FOR UPDATE;

  -- IDEMPOTENCIA: reintento tras respuesta perdida → se devuelve lo ya registrado.
  SELECT jsonb_agg(
           jsonb_build_object(
             'currency', t.currency, 'amount', t.amount, 'account_id', t.account_id,
             'transaction_id', t.id, 'folio', t.document_folio
           ) ORDER BY t.id
         )
    INTO v_existing
  FROM public.transactions t
  WHERE t.user_id = v_business
    AND t.client_uuid IN (
      SELECT md5(p_client_uuid::text || ':' || cur)::uuid
      FROM (
        SELECT DISTINCT p.currency AS cur
        FROM public.products p
        WHERE p.user_id = v_business
          AND p.id IN (SELECT (e ->> 'product_id')::bigint FROM jsonb_array_elements(p_items) e)
      ) c
    );
  IF v_existing IS NOT NULL THEN
    RETURN jsonb_build_object(
      'client_uuid', p_client_uuid,
      'idempotent', true,
      'folio', v_existing -> 0 ->> 'folio',
      'transactions', v_existing
    );
  END IF;

  FOR v_it IN
    SELECT (e ->> 'product_id')::bigint AS product_id, SUM((e ->> 'quantity')::numeric) AS qty
    FROM jsonb_array_elements(p_items) e
    GROUP BY 1
    ORDER BY 1
  LOOP
    SELECT p.name, p.stock, p.sale_quota, p.is_for_sale INTO v_p
    FROM public.products p
    WHERE p.id = v_it.product_id AND p.user_id = v_business;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Un producto del ticket ya no existe' USING ERRCODE = 'P0002';
    END IF;
    IF NOT COALESCE(v_p.is_for_sale, false) THEN
      RAISE EXCEPTION 'El producto "%" ya no está a la venta', v_p.name USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(v_p.stock, 0) < v_it.qty THEN
      RAISE EXCEPTION 'Stock insuficiente de "%": quedan % y se piden %',
        v_p.name, COALESCE(v_p.stock, 0), v_it.qty USING ERRCODE = '23514';
    END IF;
    -- Cupo de venta al cliente (compartido con la tienda web).
    IF v_p.sale_quota IS NOT NULL AND v_p.sale_quota < v_it.qty THEN
      RAISE EXCEPTION 'Cupo de venta insuficiente de "%": quedan % para clientes y se piden %',
        v_p.name, trim_scale(v_p.sale_quota)::text, trim_scale(v_it.qty)::text USING ERRCODE = '23514';
    END IF;
  END LOOP;

  SELECT store_income_accounts INTO v_cfg
  FROM public.business_settings
  WHERE user_id = v_business;

  -- ── ¿Cobro en otra moneda? (solo efectivo) ──
  v_pay_cur := upper(NULLIF(btrim(v_payload ->> 'pay_currency'), ''));
  v_pay_amt := NULLIF(v_payload ->> 'pay_tendered', '')::numeric;
  IF v_method = 'cash' AND v_pay_cur IS NOT NULL THEN
    PERFORM 1
    FROM jsonb_array_elements(p_items) e
    JOIN public.products p ON p.id = (e ->> 'product_id')::bigint AND p.user_id = v_business
    WHERE p.currency <> v_pay_cur;
    v_cross := FOUND;
  END IF;

  IF v_cross THEN
    IF v_pay_amt IS NULL OR v_pay_amt <= 0 THEN
      RAISE EXCEPTION 'Indica cuánto entrega el cliente en %', v_pay_cur USING ERRCODE = '22023';
    END IF;
    IF v_pay_cur <> 'CUP' THEN
      PERFORM 1 FROM public.business_currencies bc
       WHERE bc.user_id = v_business AND bc.currency_code = v_pay_cur AND bc.is_active = true;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'La moneda % no está activa en este negocio', v_pay_cur USING ERRCODE = '22023';
      END IF;
    END IF;

    v_rate_pay := public.pos_cup_per_unit(v_business, v_pay_cur, v_date, true);

    -- Total del ticket expresado en CUP (suma por moneda, cada una a su tasa del día).
    SELECT round(SUM(round(s.amount, 2) * public.pos_cup_per_unit(v_business, s.currency, v_date, true)), 2)
      INTO v_t_cup
    FROM (
      SELECT p.currency AS currency,
             SUM((e ->> 'quantity')::numeric * COALESCE(NULLIF(e ->> 'unit_price', '')::numeric, p.unit_price)) AS amount
      FROM jsonb_array_elements(p_items) e
      JOIN public.products p ON p.id = (e ->> 'product_id')::bigint AND p.user_id = v_business
      GROUP BY p.currency
    ) s;

    v_a_cup  := round(v_pay_amt * v_rate_pay, 2);
    v_change := v_a_cup - v_t_cup;
    IF v_change < 0 THEN
      RAISE EXCEPTION 'Faltan % CUP para cubrir el ticket (entregó % CUP, total % CUP)',
        to_char(-v_change, 'FM999999990.00'), to_char(v_a_cup, 'FM999999990.00'), to_char(v_t_cup, 'FM999999990.00')
        USING ERRCODE = '23514';
    END IF;
    v_cross_json := jsonb_build_object(
      'pay_currency', v_pay_cur,
      'pay_tendered', v_pay_amt,
      'cup_per_pay_unit', v_rate_pay,
      'total_cup', v_t_cup,
      'tendered_cup', v_a_cup,
      'change_cup', v_change
    );
  END IF;

  INSERT INTO public.document_sequences (user_id, receipt_next, updated_at)
  VALUES (v_business, 1, now())
  ON CONFLICT (user_id) DO NOTHING;
  UPDATE public.document_sequences
     SET receipt_next = receipt_next + 1, updated_at = now()
   WHERE user_id = v_business
   RETURNING receipt_next - 1 INTO v_next;
  v_folio := 'R-' || lpad(v_next::text, 6, '0');

  -- Un ingreso por moneda del precio (no mezcla CUP y USD).
  FOR v_cur IN
    SELECT p.currency AS currency,
           SUM((e ->> 'quantity')::numeric * COALESCE(NULLIF(e ->> 'unit_price', '')::numeric, p.unit_price)) AS amount
    FROM jsonb_array_elements(p_items) e
    JOIN public.products p ON p.id = (e ->> 'product_id')::bigint AND p.user_id = v_business
    GROUP BY p.currency
    ORDER BY p.currency
  LOOP
    v_account_id := public.pos_resolve_account(v_business, v_cur.currency, v_overrides, v_cfg);

    SELECT
      string_agg(pr.name || ' ×' || trim(to_char(l.qty, 'FM999999990.######')), ', ' ORDER BY pr.name),
      jsonb_agg(jsonb_build_object('name', pr.name, 'qty', l.qty, 'unit_price', l.price) ORDER BY pr.name)
      INTO v_summary, v_items_json
    FROM (
      SELECT (e ->> 'product_id')::bigint AS product_id,
             (e ->> 'quantity')::numeric AS qty,
             COALESCE(NULLIF(e ->> 'unit_price', '')::numeric, p.unit_price) AS price
      FROM jsonb_array_elements(p_items) e
      JOIN public.products p ON p.id = (e ->> 'product_id')::bigint AND p.user_id = v_business
      WHERE p.currency = v_cur.currency
    ) l
    JOIN public.products pr ON pr.id = l.product_id;

    v_desc := 'Venta mostrador ' || v_folio;
    IF v_summary IS NOT NULL AND v_summary <> '' THEN
      v_desc := v_desc || ' · ' || left(v_summary, 160);
      IF char_length(v_summary) > 160 THEN
        v_desc := v_desc || '…';
      END IF;
    END IF;

    v_received := NULLIF(v_payload -> 'received' ->> v_cur.currency, '')::numeric;

    INSERT INTO public.transactions (
      user_id, date, amount, currency, category, description, type,
      contact_id, status, due_date, paid_amount, account_id, document_folio, details, client_uuid
    )
    VALUES (
      v_business, v_date, v_cur.amount, v_cur.currency, 'Ventas', v_desc, 'income',
      v_contact_id, 'paid', NULL, v_cur.amount, v_account_id, v_folio,
      jsonb_strip_nulls(jsonb_build_object(
        'sale', true,
        'source', 'mostrador',
        'cashier_id', auth.uid(),
        'sold_at', now(),
        'order', v_folio,
        'payment_method', v_method,
        'payment_label', v_label,
        'note', v_note,
        'received', CASE WHEN v_cross THEN NULL ELSE v_received END,
        'change', CASE WHEN v_cross THEN NULL WHEN v_received IS NOT NULL THEN GREATEST(v_received - v_cur.amount, 0) END,
        'items', COALESCE(v_items_json, '[]'::jsonb)
      )) || COALESCE(v_cross_json, '{}'::jsonb),
      md5(p_client_uuid::text || ':' || v_cur.currency)::uuid
    )
    RETURNING id INTO v_tx_id;

    FOR v_it IN
      SELECT (e ->> 'product_id')::bigint AS product_id,
             (e ->> 'quantity')::numeric AS quantity,
             COALESCE(NULLIF(e ->> 'unit_price', '')::numeric, p.unit_price) AS unit_price,
             p.avg_cost AS avg_cost
      FROM jsonb_array_elements(p_items) e
      JOIN public.products p ON p.id = (e ->> 'product_id')::bigint AND p.user_id = v_business
      WHERE p.currency = v_cur.currency
    LOOP
      UPDATE public.products
        SET stock = stock - v_it.quantity,
            sale_quota = CASE WHEN sale_quota IS NULL THEN NULL
                              ELSE GREATEST(sale_quota - v_it.quantity, 0) END,
            updated_at = now()
        WHERE id = v_it.product_id AND user_id = v_business;

      INSERT INTO public.movements (product_id, qty, type, user_id, unit_cost, transaction_id, moved_at)
      VALUES (v_it.product_id, v_it.quantity, 'out', v_business, v_it.avg_cost, v_tx_id, now());

      INSERT INTO public.sale_items (user_id, transaction_id, product_id, qty, unit_price, unit_cost)
      VALUES (v_business, v_tx_id, v_it.product_id, v_it.quantity, v_it.unit_price, v_it.avg_cost);
    END LOOP;

    v_sales_by := v_sales_by || jsonb_build_object(v_cur.currency, round(v_cur.amount, 2));
    v_results := v_results || jsonb_build_object(
      'currency', v_cur.currency,
      'amount', v_cur.amount,
      'account_id', v_account_id,
      'transaction_id', v_tx_id,
      'folio', v_folio
    );
  END LOOP;

  -- ── Cobro en otra moneda: cada caja queda con lo que de verdad entró / salió ──
  -- Caja deseada: + lo entregado en la moneda de pago, − el vuelto en CUP.
  -- Asiento 'Cambio de moneda' = deseado − lo ya acreditado por 'Ventas' en esa moneda.
  IF v_cross THEN
    v_desired := jsonb_build_object(v_pay_cur, v_pay_amt);
    v_desired := jsonb_set(
      v_desired, ARRAY['CUP'],
      to_jsonb(COALESCE((v_desired ->> 'CUP')::numeric, 0) - v_change)
    );

    FOR v_fx IN
      SELECT k AS cur FROM (
        SELECT jsonb_object_keys(v_desired) AS k
        UNION
        SELECT jsonb_object_keys(v_sales_by)
      ) u
      ORDER BY k
    LOOP
      v_delta := round(
        COALESCE((v_desired ->> v_fx.cur)::numeric, 0) - COALESCE((v_sales_by ->> v_fx.cur)::numeric, 0), 2);
      CONTINUE WHEN v_delta = 0;

      v_account_id := public.pos_resolve_account(v_business, v_fx.cur, v_overrides, v_cfg);

      INSERT INTO public.transactions (
        user_id, date, amount, currency, category, description, type,
        status, paid_amount, account_id, document_folio, details, client_uuid
      )
      VALUES (
        v_business, v_date, abs(v_delta), v_fx.cur, 'Cambio de moneda',
        'Cambio de moneda · ticket ' || v_folio || ' (paga en ' || v_pay_cur || ')',
        CASE WHEN v_delta > 0 THEN 'income' ELSE 'expense' END,
        'paid', abs(v_delta), v_account_id, v_folio,
        jsonb_strip_nulls(jsonb_build_object(
          'source', 'mostrador_fx',
          'fx_for', v_folio,
          'cashier_id', auth.uid(),
          'sold_at', now(),
          'payment_method', 'cash'
        )) || v_cross_json,
        md5(p_client_uuid::text || ':fx:' || v_fx.cur)::uuid
      )
      RETURNING id INTO v_tx_id;

      v_fx_results := v_fx_results || jsonb_build_object(
        'currency', v_fx.cur,
        'delta', v_delta,
        'account_id', v_account_id,
        'transaction_id', v_tx_id
      );
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'client_uuid', p_client_uuid,
    'idempotent', false,
    'folio', v_folio,
    'transactions', v_results,
    'cross', COALESCE(v_cross_json, 'null'::jsonb),
    'fx_adjustments', v_fx_results
  );
END;
$$;

-- ── 7. pos_get_context: el Mostrador ve el stock ofrecido ─────────────────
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
        SELECT pr.id, pr.name, pr.category, pr.unit_price, pr.currency,
               private.product_sellable_qty(pr.stock, pr.sale_quota) AS stock,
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

-- ── 8. Aviso «cupo agotado» (solo si el centro de notificaciones existe) ──
DO $do$
BEGIN
  IF to_regprocedure('private.push_notification(uuid,text,text,text,jsonb,text,text,uuid,text,text)') IS NOT NULL
     AND to_regprocedure('private.havana_day()') IS NOT NULL THEN
    EXECUTE $f$
      CREATE OR REPLACE FUNCTION private.trg_notify_sale_quota()
      RETURNS trigger
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path TO 'public', 'pg_temp'
      AS $$
      BEGIN
        IF NEW.user_id IS NOT NULL
           AND NEW.sale_quota = 0
           AND COALESCE(OLD.sale_quota, 0) > 0
           AND NEW.stock < OLD.stock
           AND NEW.stock > 0 THEN
          PERFORM private.push_notification(
            NEW.user_id, 'stock_low',
            'Cupo de venta agotado: ' || NEW.name,
            'Ya no hay unidades para clientes (Mostrador y tienda). Quedan '
              || trim_scale(NEW.stock)::text
              || ' en almacén; sube el cupo cuando quieras ofrecer más.',
            jsonb_build_object('product_id', NEW.id),
            '/almacen', 'warning', NULL,
            'quota_out:' || NEW.id || ':' || private.havana_day(),
            'warehouse.view'
          );
        END IF;
        RETURN NEW;
      EXCEPTION WHEN OTHERS THEN
        RETURN NEW;
      END;
      $$
    $f$;
    REVOKE ALL ON FUNCTION private.trg_notify_sale_quota() FROM PUBLIC, anon, authenticated;

    DROP TRIGGER IF EXISTS trg_notify_sale_quota ON public.products;
    CREATE TRIGGER trg_notify_sale_quota
      AFTER UPDATE OF sale_quota ON public.products
      FOR EACH ROW
      WHEN (OLD.sale_quota IS DISTINCT FROM NEW.sale_quota)
      EXECUTE FUNCTION private.trg_notify_sale_quota();
  END IF;
END
$do$;

COMMIT;
