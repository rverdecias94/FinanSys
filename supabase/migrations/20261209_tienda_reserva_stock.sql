-- ============================================================
-- Tienda Élite — Reserva de stock por pedido pendiente
-- Fecha: 2026-12-09
-- ============================================================
-- PROBLEMA. Un pedido de la tienda quedaba "pendiente" sin apartar nada:
--   · dos clientes podían pedir las últimas unidades a la vez (el servidor
--     comparaba contra products.stock SIN bloqueo y sin contar pedidos
--     pendientes), y el titular solo se enteraba al ACEPTAR
--     («Stock insuficiente»);
--   · la tienda pública mostraba/permitía cantidades que ya estaban
--     prometidas a otros pedidos.
--
-- REGLA NUEVA (reserva).
--   reservado(producto)  = SUM(catalog_order_items.quantity) de pedidos con
--                          catalog_orders.status = 'pending'
--   disponible(producto) = GREATEST(products.stock − reservado, 0)
--   · Crear un pedido valida contra el DISPONIBLE y, en la misma transacción,
--     bloquea los productos (FOR UPDATE, en orden por id) → dos pedidos
--     simultáneos sobre el mismo producto se serializan: el segundo ve el
--     reservado del primero. Todo o nada.
--   · Rechazar un pedido lo saca de 'pending' → la reserva se libera sola.
--   · Aceptar (accept_store_order, NO se modifica) convierte la reserva en
--     venta: descuenta products.stock y deja de ser 'pending' → el disponible
--     queda coherente. Los pedidos pendientes NO tocan products.stock.
--
-- get_store publica ahora, por producto:
--   · sold_out       = disponible <= 0
--   · low_stock_qty  = disponible, solo si 0 < disponible <= min_stock (def. 5)
--   · max_qty        = LEAST(disponible, 99) → tope de compra para el botón «+»
--   El stock completo NO se publica (decisión consciente): solo el tope de
--   compra y el aviso «Quedan N» cuando es bajo.
--
-- LÍMITES CONOCIDOS.
--   · Las reservas no caducan: duran hasta aceptar o rechazar el pedido.
--   · Una salida manual de almacén / venta interna puede dejar el stock por
--     debajo de lo reservado (no se bloquea): entonces ACEPTAR fallará con
--     «Stock insuficiente» y el titular decide (ajustar stock o rechazar).
-- Idempotente: se puede aplicar más de una vez.
-- ============================================================

BEGIN;

-- ── 1. Índices para calcular lo reservado rápido ──────────────────────────
CREATE INDEX IF NOT EXISTS catalog_order_items_product_idx
  ON public.catalog_order_items (product_id);

CREATE INDEX IF NOT EXISTS catalog_orders_pending_idx
  ON public.catalog_orders (business_id)
  WHERE status = 'pending';

-- ── 2. Unidades reservadas por pedidos pendientes ─────────────────────────
CREATE SCHEMA IF NOT EXISTS private;

CREATE OR REPLACE FUNCTION private.product_reserved_qty(p_business uuid, p_product bigint)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT COALESCE(SUM(oi.quantity), 0)
  FROM public.catalog_order_items AS oi
  JOIN public.catalog_orders AS o ON o.id = oi.order_id
  WHERE oi.product_id = p_product
    AND o.business_id = p_business
    AND o.status = 'pending';
$$;

REVOKE ALL ON FUNCTION private.product_reserved_qty(uuid, bigint) FROM PUBLIC, anon, authenticated;

-- ── 3. submit_public_catalog_order: valida contra el disponible y bloquea ──
-- MISMA firma (9 args) y mismas validaciones previas que
-- 20261203_tienda_zones_3_submit.sql (slug, cliente, notas, entrega, zona
-- congelada). Cambia SOLO la parte de productos.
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
    SELECT p.name, COALESCE(p.stock, 0)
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

-- ── 4. get_store: disponibilidad real (stock − reservado) ─────────────────
-- Cuerpo idéntico a 20261205_tienda_get_store_v3.sql salvo 'products'.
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
                 COALESCE(p.stock, 0) - private.product_reserved_qty(p.user_id, p.id),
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

GRANT EXECUTE ON FUNCTION public.get_store(text) TO anon, authenticated;

-- ── 5. Avisos de pedidos: abrir directamente la pestaña «Pedidos» ─────────
-- Los avisos de la tienda enlazaban a '/mi-tienda' (pestaña Configuración).
-- Ahora enlazan a '/mi-tienda?tab=orders'. Solo se actualiza si el centro de
-- notificaciones (20261208_*) ya está aplicado; si no, se omite sin error.
-- Las dos funciones son copia EXACTA de 20261208_notification_producers.sql
-- cambiando solo la URL.
DO $do$
BEGIN
  IF to_regprocedure('private.trg_notify_store_order_new()') IS NOT NULL THEN
    EXECUTE $f$
      CREATE OR REPLACE FUNCTION private.trg_notify_store_order_new()
      RETURNS trigger
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path TO 'public', 'pg_temp'
      AS $$
      BEGIN
        IF NEW.source = 'tienda' AND NEW.status = 'pending' THEN
          PERFORM private.push_notification(
            NEW.business_id,
            'store_order_new',
            'Nuevo pedido de ' || COALESCE(NULLIF(btrim(NEW.customer_name), ''), 'un cliente'),
            CASE WHEN NEW.delivery_method = 'shipping' THEN 'Entrega a domicilio · ' ELSE 'Recoge en tienda · ' END
              || 'revísalo y acéptalo.',
            jsonb_build_object('order_id', NEW.id, 'order_number', NEW.order_number),
            '/mi-tienda?tab=orders',
            'success',
            NULL,
            'store_order:' || NEW.id,
            NULL
          );
        END IF;
        RETURN NEW;
      EXCEPTION WHEN OTHERS THEN
        RETURN NEW;
      END;
      $$
    $f$;
    REVOKE ALL ON FUNCTION private.trg_notify_store_order_new() FROM PUBLIC, anon, authenticated;
  END IF;

  IF to_regprocedure('private.trg_notify_store_order_shipping()') IS NOT NULL THEN
    EXECUTE $f$
      CREATE OR REPLACE FUNCTION private.trg_notify_store_order_shipping()
      RETURNS trigger
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path TO 'public', 'pg_temp'
      AS $$
      BEGIN
        IF NEW.source = 'tienda'
           AND NEW.status = 'accepted'
           AND OLD.status IS DISTINCT FROM 'accepted'
           AND NEW.delivery_method = 'shipping' THEN
          PERFORM private.push_notification(
            NEW.business_id,
            'store_order_shipping',
            'Coordina la entrega: ' || COALESCE(NULLIF(btrim(NEW.customer_name), ''), 'cliente'),
            'Pedido aceptado con mensajería. Escribe al cliente para acordar la entrega.',
            jsonb_build_object('order_id', NEW.id, 'order_number', NEW.order_number),
            '/mi-tienda?tab=orders',
            'warning',
            NULL,
            'store_shipping:' || NEW.id,
            NULL
          );
        END IF;
        RETURN NEW;
      EXCEPTION WHEN OTHERS THEN
        RETURN NEW;
      END;
      $$
    $f$;
    REVOKE ALL ON FUNCTION private.trg_notify_store_order_shipping() FROM PUBLIC, anon, authenticated;
  END IF;

  -- Avisos ya guardados.
  IF to_regclass('public.notifications') IS NOT NULL THEN
    UPDATE public.notifications
       SET action_url = '/mi-tienda?tab=orders'
     WHERE type LIKE 'store_order%'
       AND action_url = '/mi-tienda';
  END IF;
END
$do$;

COMMIT;
