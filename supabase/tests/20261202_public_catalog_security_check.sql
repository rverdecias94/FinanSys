-- Ejecutar después de aplicar 20261202214754_public_catalog_manual_orders.sql.

SELECT relname AS table_name, relrowsecurity AS rls_enabled
FROM pg_class
WHERE oid IN (
  'public.catalog_orders'::regclass,
  'public.catalog_order_items'::regclass
)
ORDER BY relname;

-- Esperado: RLS activo en ambas tablas.

SELECT
  has_table_privilege('anon', 'public.catalog_orders', 'SELECT') AS anon_reads_orders,
  has_table_privilege('anon', 'public.catalog_order_items', 'SELECT') AS anon_reads_order_items,
  has_table_privilege('authenticated', 'public.catalog_orders', 'SELECT') AS owner_reads_orders,
  has_table_privilege('authenticated', 'public.catalog_order_items', 'SELECT') AS owner_reads_order_items,
  has_table_privilege('authenticated', 'public.catalog_orders', 'INSERT') AS owner_inserts_orders_directly,
  has_table_privilege('authenticated', 'public.catalog_order_items', 'INSERT') AS owner_inserts_items_directly;

-- Esperado: anon_* y *_directly = false; owner_reads_* = true.

SELECT
  has_function_privilege('anon', 'public.get_public_catalog(text)', 'EXECUTE') AS anon_reads_catalog_rpc,
  has_function_privilege('anon', 'public.submit_public_catalog_order(text,text,text,text,jsonb)', 'EXECUTE') AS anon_submits_order_rpc,
  has_function_privilege('anon', 'public.set_catalog_order_status(uuid,text)', 'EXECUTE') AS anon_changes_order_status,
  has_function_privilege('authenticated', 'public.set_catalog_order_status(uuid,text)', 'EXECUTE') AS owner_changes_order_status;

-- Esperado: las dos primeras y owner_changes_order_status = true; anon_changes_order_status = false.

SELECT
  proname,
  prosecdef AS security_definer,
  proconfig
FROM pg_proc
WHERE oid IN (
  'public.get_public_catalog(text)'::regprocedure,
  'public.submit_public_catalog_order(text,text,text,text,jsonb)'::regprocedure,
  'public.set_catalog_order_status(uuid,text)'::regprocedure
)
ORDER BY proname;

-- Esperado: SECURITY DEFINER y search_path="" en las tres funciones.
