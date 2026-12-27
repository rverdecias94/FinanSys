-- Clientes (plan Élite): historial de compras por cliente, SOLO LECTURA.
-- Diseño: docs/superpowers/specs/2026-12-26-clientes-elite-design.md
-- Sin tablas, columnas ni triggers: no puede afectar a una venta. Idempotente.
-- Prueba (con ROLLBACK): supabase/tests/customer_history_prod_rollback.sql

-- Llave de teléfono: dígitos internacionales («5355555555») o NULL si no se entiende.
-- Debe coincidir con phoneKey() de src/utils/phoneCu.js.
CREATE OR REPLACE FUNCTION private.customer_phone_key(p_phone text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT CASE
    WHEN position('@' IN p_phone) > 0 THEN NULL
    WHEN NOT s.intl AND length(s.d) = 8 THEN '53' || s.d
    WHEN s.d LIKE '53%' THEN CASE WHEN length(s.d) = 10 THEN s.d END
    WHEN s.intl AND length(s.d) BETWEEN 8 AND 15 THEN s.d
  END
  FROM (
    SELECT regexp_replace(r.raw, '^00', '') AS d,
           (btrim(p_phone) LIKE '+%' OR r.raw LIKE '00%') AS intl
    FROM (SELECT regexp_replace(p_phone, '\D', '', 'g') AS raw) r
  ) s
$function$;

-- Solo el titular con plan Élite. Devuelve su negocio.
CREATE OR REPLACE FUNCTION private.assert_customers_access()
RETURNS uuid
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR public.get_current_business_id() IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Solo el titular del negocio puede ver Clientes' USING ERRCODE = '42501', HINT = 'owner_required';
  END IF;
  IF public.get_effective_plan_id(v_uid) IS DISTINCT FROM 'ultra' THEN
    RAISE EXCEPTION 'Clientes está disponible en el plan Élite' USING ERRCODE = '42501', HINT = 'elite_required';
  END IF;
  RETURN v_uid;
END;
$function$;

-- Contactos que pueden ser clientes, con la persona a la que pertenecen
-- («p:teléfono», o «c:id» si no tienen un teléfono válido). Los empleados nunca cuentan.
CREATE OR REPLACE FUNCTION private.customer_contacts(p_business uuid)
RETURNS TABLE (person text, contact_id bigint, name text, is_active boolean, is_customer boolean, created_at timestamptz)
LANGUAGE sql
STABLE
SET search_path TO ''
AS $function$
  SELECT COALESCE('p:' || private.customer_phone_key(c.phone), 'c:' || c.id::text),
         c.id, c.name, c.is_active, c.kind IN ('cliente', 'ambos'), c.created_at
  FROM public.contacts c
  WHERE c.user_id = p_business AND c.kind <> 'empleado'
$function$;

-- Ventas no anuladas con su persona (NULL = sin identificar). Una compra = un ticket o un pedido,
-- aunque tenga varias monedas o varios cobros (`purchase`). Las ventas guardan el día local a medianoche UTC.
CREATE OR REPLACE FUNCTION private.customer_purchases(p_business uuid)
RETURNS TABLE (
  person text, purchase text, tx_id bigint, day date, source text, order_number integer, folio text,
  description text, order_name text, currency text, amount numeric
)
LANGUAGE sql
STABLE
SET search_path TO ''
AS $function$
  SELECT COALESCE('p:' || private.customer_phone_key(o.customer_contact), cc.person),
         CASE WHEN o.id IS NOT NULL THEN 'o:' || o.id::text
              WHEN t.document_folio IS NOT NULL THEN 'f:' || t.document_folio
              ELSE 't:' || t.id::text END,
         t.id,
         (t.date AT TIME ZONE 'UTC')::date,
         CASE WHEN t.details ->> 'source' = 'tienda' THEN 'web'
              WHEN t.details ->> 'source' = 'mostrador' THEN 'mostrador'
              ELSE 'finanzas' END,
         o.order_number, t.document_folio, t.description, NULLIF(btrim(o.customer_name), ''),
         t.currency, t.amount
  FROM public.transactions t
  LEFT JOIN public.catalog_orders o
    ON o.business_id = p_business AND o.id::text = t.details ->> 'catalog_order_id'
  LEFT JOIN private.customer_contacts(p_business) cc ON cc.contact_id = t.contact_id
  WHERE t.user_id = p_business
    AND t.type = 'income'
    AND t.category = 'Ventas'
    AND t.status <> 'void'
    AND COALESCE(t.details ->> 'source', '') NOT IN ('mostrador_fx', 'mensajeria_paso')
$function$;

CREATE OR REPLACE FUNCTION public.get_customers()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
SET row_security TO 'off'
AS $function$
DECLARE
  v_business uuid := private.assert_customers_access();
  v_limit constant integer := 2000;
BEGIN
  RETURN (
    WITH sales AS MATERIALIZED (
      SELECT * FROM private.customer_purchases(v_business)
    ),
    ct AS MATERIALIZED (
      SELECT * FROM private.customer_contacts(v_business)
    ),
    -- Quitado de la lista: tiene contacto y ninguno está activo.
    hidden AS (
      SELECT c.person FROM ct c GROUP BY c.person HAVING NOT bool_or(c.is_active)
    ),
    people AS (
      SELECT s.person, count(DISTINCT s.purchase) AS purchases, count(DISTINCT s.day) AS visits,
             min(s.day) AS first_day, max(s.day) AS last_day
      FROM sales s
      WHERE s.person IS NOT NULL AND NOT EXISTS (SELECT 1 FROM hidden h WHERE h.person = s.person)
      GROUP BY s.person
    ),
    totals AS (
      SELECT x.person, jsonb_object_agg(x.currency, x.amount) AS totals
      FROM (SELECT s.person, s.currency, round(sum(s.amount), 2) AS amount FROM sales s GROUP BY 1, 2) x
      GROUP BY x.person
    ),
    rhythm AS (
      SELECT g.person, percentile_cont(0.5) WITHIN GROUP (ORDER BY g.gap) AS days
      FROM (
        SELECT d.person, d.day - lag(d.day) OVER (PARTITION BY d.person ORDER BY d.day) AS gap
        FROM (SELECT DISTINCT s.person, s.day FROM sales s) d
      ) g
      WHERE g.gap IS NOT NULL
      GROUP BY g.person
      HAVING count(*) >= 2
    ),
    debt AS (
      SELECT x.person, jsonb_object_agg(x.currency, x.owed) AS debt
      FROM (
        SELECT c.person, t.currency, round(sum(t.amount - COALESCE(t.paid_amount, 0)), 2) AS owed
        FROM public.transactions t JOIN ct c ON c.contact_id = t.contact_id
        WHERE t.user_id = v_business AND t.type = 'income' AND t.status IN ('pending', 'partial')
        GROUP BY 1, 2
      ) x
      WHERE x.owed > 0
      GROUP BY x.person
    ),
    main_contact AS (
      SELECT DISTINCT ON (c.person) c.person, c.contact_id, c.name
      FROM ct c WHERE c.is_active
      ORDER BY c.person, c.is_customer DESC, c.created_at, c.contact_id
    ),
    contact_ids AS (
      SELECT c.person, jsonb_agg(c.contact_id ORDER BY c.contact_id) AS ids
      FROM ct c WHERE c.is_active GROUP BY c.person
    ),
    order_names AS (
      SELECT DISTINCT ON (s.person) s.person, s.order_name
      FROM sales s WHERE s.order_name IS NOT NULL
      ORDER BY s.person, s.day DESC, s.tx_id DESC
    ),
    rows AS (
      SELECT p.last_day, p.person, jsonb_build_object(
        'key', p.person,
        'phone', CASE WHEN p.person LIKE 'p:%' THEN substr(p.person, 3) END,
        'name', COALESCE(mc.name, n.order_name, 'Sin nombre'),
        'contact_id', mc.contact_id,
        'contact_ids', COALESCE(ci.ids, '[]'::jsonb),
        'totals', t.totals,
        'debt', COALESCE(d.debt, '{}'::jsonb),
        'purchases', p.purchases,
        'visits', p.visits,
        'first', p.first_day,
        'last', p.last_day,
        'rhythm', r.days
      ) AS row
      FROM people p
      JOIN totals t ON t.person = p.person
      LEFT JOIN rhythm r ON r.person = p.person
      LEFT JOIN debt d ON d.person = p.person
      LEFT JOIN main_contact mc ON mc.person = p.person
      LEFT JOIN contact_ids ci ON ci.person = p.person
      LEFT JOIN order_names n ON n.person = p.person
      ORDER BY p.last_day DESC, p.person
      LIMIT v_limit
    )
    SELECT jsonb_build_object(
      'business_name', (SELECT NULLIF(btrim(b.store_name), '') FROM public.business_settings b WHERE b.user_id = v_business),
      'customers', COALESCE((SELECT jsonb_agg(rows.row ORDER BY rows.last_day DESC, rows.person) FROM rows), '[]'::jsonb),
      'unassigned', (SELECT count(DISTINCT s.purchase) FROM sales s WHERE s.person IS NULL AND s.source <> 'finanzas'),
      'truncated', (SELECT count(*) > v_limit FROM people)
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_customer_detail(p_key text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
SET row_security TO 'off'
AS $function$
DECLARE
  v_business uuid := private.assert_customers_access();
BEGIN
  RETURN (
    WITH sales AS MATERIALIZED (
      SELECT * FROM private.customer_purchases(v_business) s WHERE s.person = p_key
    ),
    lines AS MATERIALIZED (
      SELECT s.purchase, si.product_id, pr.name, pr.stock_unit, sum(si.qty) AS qty
      FROM sales s
      JOIN public.sale_items si ON si.transaction_id = s.tx_id AND si.user_id = v_business
      JOIN public.products pr ON pr.id = si.product_id
      GROUP BY 1, 2, 3, 4
    ),
    items AS (
      SELECT l.purchase, jsonb_agg(jsonb_build_object('name', l.name, 'qty', l.qty, 'stock_unit', l.stock_unit) ORDER BY l.name) AS items
      FROM lines l GROUP BY l.purchase
    ),
    totals AS (
      SELECT x.purchase, jsonb_object_agg(x.currency, x.amount) AS totals
      FROM (SELECT s.purchase, s.currency, round(sum(s.amount), 2) AS amount FROM sales s GROUP BY 1, 2) x
      GROUP BY x.purchase
    ),
    purchases AS (
      SELECT s.purchase, max(s.day) AS day, max(s.tx_id) AS tx_id, max(s.source) AS source,
             max(s.order_number) AS order_number, max(s.folio) AS folio, min(s.description) AS description
      FROM sales s GROUP BY s.purchase
      ORDER BY max(s.day) DESC, max(s.tx_id) DESC
      LIMIT 100
    ),
    top AS (
      SELECT l.name, l.stock_unit, count(*) AS purchases, sum(l.qty) AS qty
      FROM lines l GROUP BY l.product_id, l.name, l.stock_unit
      ORDER BY count(*) DESC, sum(l.qty) DESC, l.name
      LIMIT 5
    ),
    names AS (
      SELECT DISTINCT ON (lower(x.name)) x.name
      FROM (
        SELECT s.order_name AS name FROM sales s WHERE s.order_name IS NOT NULL
        UNION ALL
        SELECT btrim(c.name) FROM private.customer_contacts(v_business) c WHERE c.person = p_key AND c.is_active
      ) x
      ORDER BY lower(x.name), x.name
      LIMIT 10
    )
    SELECT jsonb_build_object(
      'key', p_key,
      'names', COALESCE((SELECT jsonb_agg(n.name) FROM names n), '[]'::jsonb),
      'top_products', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('name', t.name, 'stock_unit', t.stock_unit, 'purchases', t.purchases, 'qty', t.qty)
                         ORDER BY t.purchases DESC, t.qty DESC, t.name) FROM top t), '[]'::jsonb),
      'purchases', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', p.purchase, 'day', p.day, 'source', p.source, 'order_number', p.order_number, 'folio', p.folio,
          'description', CASE WHEN i.items IS NULL THEN p.description END,
          'totals', t.totals, 'items', COALESCE(i.items, '[]'::jsonb)
        ) ORDER BY p.day DESC, p.tx_id DESC)
        FROM purchases p
        JOIN totals t ON t.purchase = p.purchase
        LEFT JOIN items i ON i.purchase = p.purchase), '[]'::jsonb)
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION private.customer_phone_key(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.assert_customers_access() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.customer_contacts(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.customer_purchases(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_customers() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_customer_detail(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_customers() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_customer_detail(text) TO authenticated;

NOTIFY pgrst, 'reload schema';
