-- Fidelización de clientes (plan Élite): grupos con % de descuento + sugerencias por conducta.
-- Diseño: docs/superpowers/specs/2027-01-02-fidelizacion-clientes-design.md
-- Aditiva e idempotente. NO toca ninguna RPC de venta ni de almacén: el descuento se aplica en el
-- cliente (Mostrador) sobre el precio, y aquí solo se guarda el grupo asignado y se leen números.
-- Si no se aplica, la app degrada con gracia (sin grupos; el Mostrador cobra igual que hoy).
-- Prueba (con ROLLBACK): supabase/tests/customer_loyalty_prod_rollback.sql

-- ── Grupos de cliente (plantillas editables del negocio) ──────────────────
-- `user_id` = el titular del negocio (como en contacts/store_coupons). FK a auth.users ON DELETE
-- CASCADE: al borrar la cuenta, sus grupos se van con ella (coherente con §4.2; no es columna de autor).
CREATE TABLE IF NOT EXISTS public.customer_groups (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  name           text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 40),
  discount_pct   numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount_pct >= 0 AND discount_pct <= 90),
  auto_adjust    boolean NOT NULL DEFAULT false,
  min_spend_90d  numeric(14,2) CHECK (min_spend_90d IS NULL OR min_spend_90d >= 0),
  spend_currency text CHECK (spend_currency IS NULL OR spend_currency ~ '^[A-Z]{2,6}$'),
  min_visits_90d integer CHECK (min_visits_90d IS NULL OR min_visits_90d >= 0),
  sort           integer NOT NULL DEFAULT 0,
  active         boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_groups_user_active_idx ON public.customer_groups (user_id, active);

ALTER TABLE public.customer_groups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_groups FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.customer_groups TO authenticated;

-- Leer: cualquier miembro del negocio (el Mostrador necesita el %). Escribir: solo el titular.
DROP POLICY IF EXISTS customer_groups_read ON public.customer_groups;
CREATE POLICY customer_groups_read ON public.customer_groups
  FOR SELECT TO authenticated
  USING (user_id = public.get_current_business_id());

DROP POLICY IF EXISTS customer_groups_owner_write ON public.customer_groups;
CREATE POLICY customer_groups_owner_write ON public.customer_groups
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- ── Grupo asignado a un contacto ──────────────────────────────────────────
ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS loyalty_group_id uuid REFERENCES public.customer_groups (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS contacts_loyalty_group_idx ON public.contacts (loyalty_group_id)
  WHERE loyalty_group_id IS NOT NULL;

-- ── Clientes con su conducta de 90 días (para sugerir nivel) ───────────────
-- SOLO LECTURA. Reusa private.customer_purchases/customer_contacts (misma definición de «compra»
-- y de «persona» que Clientes). Devuelve por persona identificada: grupo asignado (del contacto
-- principal), gasto por moneda y visitas de los últimos 90 días, y su última compra.
CREATE OR REPLACE FUNCTION public.get_loyalty_customers()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
SET row_security TO 'off'
AS $function$
DECLARE
  v_business uuid := private.assert_customers_access();
  v_limit constant integer := 2000;
  v_from date := (now() AT TIME ZONE 'America/Havana')::date - 90;
BEGIN
  RETURN (
    WITH sales AS MATERIALIZED (
      SELECT * FROM private.customer_purchases(v_business)
    ),
    ct AS MATERIALIZED (
      SELECT * FROM private.customer_contacts(v_business)
    ),
    hidden AS (
      SELECT c.person FROM ct c GROUP BY c.person HAVING NOT bool_or(c.is_active)
    ),
    people AS (
      SELECT s.person, max(s.day) AS last_day
      FROM sales s
      WHERE s.person IS NOT NULL AND NOT EXISTS (SELECT 1 FROM hidden h WHERE h.person = s.person)
      GROUP BY s.person
    ),
    spend AS (
      SELECT x.person, jsonb_object_agg(x.currency, x.amount) AS totals
      FROM (
        SELECT s.person, s.currency, round(sum(s.amount), 2) AS amount
        FROM sales s WHERE s.day >= v_from GROUP BY 1, 2
      ) x
      GROUP BY x.person
    ),
    visits AS (
      SELECT s.person, count(DISTINCT s.day) AS visits90
      FROM sales s WHERE s.day >= v_from GROUP BY s.person
    ),
    main_contact AS (
      SELECT DISTINCT ON (c.person) c.person, c.contact_id, c.name
      FROM ct c WHERE c.is_active
      ORDER BY c.person, c.is_customer DESC, c.created_at, c.contact_id
    ),
    rows AS (
      SELECT p.last_day, p.person, jsonb_build_object(
        'key', p.person,
        'phone', CASE WHEN p.person LIKE 'p:%' THEN substr(p.person, 3) END,
        'name', COALESCE(mc.name, 'Sin nombre'),
        'contact_id', mc.contact_id,
        'loyalty_group_id', g.loyalty_group_id,
        'spend90', COALESCE(sp.totals, '{}'::jsonb),
        'visits90', COALESCE(v.visits90, 0),
        'last', p.last_day
      ) AS row
      FROM people p
      LEFT JOIN main_contact mc ON mc.person = p.person
      LEFT JOIN public.contacts g ON g.id = mc.contact_id AND g.user_id = v_business
      LEFT JOIN spend sp ON sp.person = p.person
      LEFT JOIN visits v ON v.person = p.person
      ORDER BY p.last_day DESC, p.person
      LIMIT v_limit
    )
    SELECT jsonb_build_object(
      'customers', COALESCE((SELECT jsonb_agg(rows.row ORDER BY rows.last_day DESC, rows.person) FROM rows), '[]'::jsonb),
      'truncated', (SELECT count(*) > v_limit FROM people)
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_loyalty_customers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_loyalty_customers() TO authenticated;

NOTIFY pgrst, 'reload schema';
