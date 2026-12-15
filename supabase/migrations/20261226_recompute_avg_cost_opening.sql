-- ECO-03 (consejo 2026-12): recompute_product_avg_cost rehacía el costo repitiendo
-- SOLO los movimientos. 14/16 productos tienen stock != Σin − Σout (stock de apertura
-- sin movimiento), así que al anular una venta el costo se recalculaba sin esas unidades
-- (+33 % en el ejemplo del informe) o caía a 0 al llegar a qty 0.
--
-- Corrección: el replay arranca con una capa de apertura implícita =
--   max(stock actual − (Σin − Σout de los movimientos vigentes), 0)
-- valorada al avg_cost actual del producto (no existe otro dato), y las salidas ya no
-- ponen avg=0 (igual que register_stock_movement: una salida no cambia el costo medio).
-- Idempotente (CREATE OR REPLACE). NO APLICAR sin OK de Roberto.

create or replace function public.recompute_product_avg_cost(p_product_id bigint)
returns numeric
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_business uuid := public.get_current_business_id();
  v_stock numeric;
  v_avg_now numeric;
  v_net numeric;
  v_avg numeric;
  v_qty numeric;
  r record;
begin
  if v_business is null then
    raise exception 'No hay negocio en contexto' using errcode = '42501';
  end if;

  select stock, coalesce(avg_cost, 0)
    into v_stock, v_avg_now
  from public.products
  where id = p_product_id and user_id = v_business
  for update;

  if not found then
    raise exception 'Producto no encontrado en el negocio' using errcode = 'P0002';
  end if;

  select coalesce(sum(case when m.type = 'in' then m.qty when m.type = 'out' then -m.qty else 0 end), 0)
    into v_net
  from public.movements m
  left join public.warehouse_documents d on d.id = m.document_id
  where m.product_id = p_product_id
    and m.user_id = v_business
    and (m.document_id is null or d.status is distinct from 'reversed');

  -- Capa de apertura: unidades en stock que ningún movimiento vigente explica.
  v_qty := greatest(coalesce(v_stock, 0) - v_net, 0);
  v_avg := v_avg_now;

  for r in
    select m.qty, m.type, m.unit_cost
    from public.movements m
    left join public.warehouse_documents d on d.id = m.document_id
    where m.product_id = p_product_id
      and m.user_id = v_business
      and (m.document_id is null or d.status is distinct from 'reversed')
    order by m.moved_at nulls last, m.id
  loop
    if r.type = 'in' then
      if r.unit_cost is not null and (v_qty + r.qty) > 0 then
        v_avg := (v_avg * v_qty + r.unit_cost * r.qty) / (v_qty + r.qty);
      end if;
      v_qty := v_qty + r.qty;
    elsif r.type = 'out' then
      v_qty := greatest(v_qty - r.qty, 0);
      -- Una salida no cambia el costo medio (no se pone a 0).
    end if;
  end loop;

  update public.products
  set avg_cost = coalesce(v_avg, 0),
      updated_at = now()
  where id = p_product_id
    and user_id = v_business;

  return coalesce(v_avg, 0);
end;
$function$;

-- Medición previa (solo SELECT): productos cuyo stock no cuadra con los movimientos.
-- select p.id, p.name, p.stock, p.avg_cost,
--        coalesce(sum(case when m.type='in' then m.qty else -m.qty end),0) as net_mov
-- from products p left join movements m on m.product_id=p.id
-- group by p.id having p.stock <> coalesce(sum(case when m.type='in' then m.qty else -m.qty end),0);
