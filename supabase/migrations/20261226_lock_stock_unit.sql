-- ============================================================================
-- Bloquea el cambio de products.stock_unit cuando el producto ya tiene historia.
-- ============================================================================
-- Cambiar saco → lb con stock/movimientos deja «3 sacos» como «3 lb» con el costo y
-- el precio en la unidad equivocada (corrupción silenciosa). La pantalla ya lo
-- impide (ProductModal); esto lo impone en la base, también para el API y los miembros.
--
-- «Con historia» = tiene algún movimiento, o stock distinto de 0, o costo promedio > 0.
-- Una conversión deliberada (script de migración de datos) activa la excepción con
--   select set_config('gestia.allow_unit_change', 'on', true);
-- dentro de su transacción. Sin esa marca, el cambio se rechaza.
-- Aditiva e idempotente. No afecta INSERT ni UPDATE que no toquen stock_unit.
-- ============================================================================

create or replace function public.guard_stock_unit_change()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  if new.stock_unit is not distinct from old.stock_unit then
    return new;
  end if;
  if coalesce(current_setting('gestia.allow_unit_change', true), '') = 'on' then
    return new;
  end if;
  if coalesce(old.stock, 0) <> 0
     or coalesce(old.avg_cost, 0) > 0
     or exists (select 1 from public.movements m where m.product_id = old.id) then
    raise exception 'No se puede cambiar la unidad de "%": ya tiene existencias, costo o movimientos. Crea un producto nuevo con la otra unidad.', old.name
      using errcode = '55000';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_stock_unit_change() from public;
revoke all on function public.guard_stock_unit_change() from anon;

drop trigger if exists trg_guard_stock_unit_change on public.products;
create trigger trg_guard_stock_unit_change
  before update of stock_unit on public.products
  for each row
  execute function public.guard_stock_unit_change();
