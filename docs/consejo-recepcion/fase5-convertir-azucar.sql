-- Fase 5 — Convertir «Azucar blanca» (id 28) de SACOS a LIBRAS (factor 100).
-- Datos reales verificados el 2026-12-14: 6 sacos, avg_cost 50000, precio 62500, cupo 5, mínimo 1,
-- 1 movimiento (id 102) y 1 línea de recepción (id 7); sin ventas, pedidos ni reservas.
-- Resultado esperado: 600 lb, costo 500/lb, precio 625/lb, cupo 500 lb, mínimo 100 lb,
-- y la recepción queda como «600 lb (6 sacos)». Dinero total sin cambios (600 × 500 = 6 × 50000).
-- Seguro: aborta si el producto ya no está en sacos o si tiene ventas/pedidos/reservas.
-- Pasar p_test := true para probar con rollback (devuelve el estado en un error).
do $$
declare
  v_id   bigint  := 28;
  v_f    numeric := 100;
  v_user uuid    := '57e72ddd-3942-4905-9101-70406b81cbc0';
  p_test boolean := false;
  v_state text;
begin
  if not exists (select 1 from public.products
                 where id = v_id and user_id = v_user and stock_unit = 'sack' and units_per_box = v_f) then
    raise exception 'El producto % ya no está en sacos (x%): nada que convertir', v_id, v_f;
  end if;
  if exists (select 1 from public.sale_items where product_id = v_id)
     or exists (select 1 from public.catalog_order_items where product_id = v_id)
     or exists (select 1 from public.stock_reservations where product_id = v_id)
     or exists (select 1 from public.stock_balances where product_id = v_id)
     or exists (select 1 from public.warehouse_tasks where product_id = v_id)
     or exists (select 1 from public.product_serials where product_id = v_id) then
    raise exception 'El producto % tiene ventas, pedidos, reservas o series: convertir a mano', v_id;
  end if;

  update public.products set
    stock_unit = 'lb', units_per_box = null,
    stock = stock * v_f, avg_cost = avg_cost / v_f, unit_price = unit_price / v_f,
    sale_quota = sale_quota * v_f, min_stock = min_stock * v_f, max_stock = max_stock * v_f,
    purchase_unit = 'sack', purchase_factor = v_f
  where id = v_id;

  update public.movements set qty = qty * v_f, unit_cost = unit_cost / v_f where product_id = v_id;

  update public.warehouse_document_lines set
    doc_qty = coalesce(doc_qty, qty), doc_unit = coalesce(doc_unit, 'sack'),
    qty = qty * v_f, unit_cost = unit_cost / v_f, qty_documented = qty_documented * v_f
  where product_id = v_id;

  if p_test then
    select format('p=%s | mov=%s | line=%s | notif_nuevas=%s',
      (select row_to_json(x) from (select stock_unit, stock, avg_cost, unit_price, sale_quota, min_stock, purchase_unit, purchase_factor from public.products where id = v_id) x),
      (select json_agg(row_to_json(m)) from (select qty, unit_cost from public.movements where product_id = v_id) m),
      (select json_agg(row_to_json(l)) from (select qty, unit_cost, qty_documented, doc_qty, doc_unit from public.warehouse_document_lines where product_id = v_id) l),
      (select count(*) from public.notifications where created_at > now() - interval '1 minute'))
    into v_state;
    raise exception 'ROLLBACK_TEST: %', v_state;
  end if;
end $$;
