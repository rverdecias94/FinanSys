-- ============================================================
-- Anular una venta devuelve también el CUPO de venta al cliente
-- Fecha: 2026-12-14
-- ============================================================
-- PROBLEMA. register_counter_sale (Mostrador) y accept_store_order (tienda web)
-- descuentan stock Y cupo (products.sale_quota). reverse_sale solo devolvía el
-- stock: tras anular una venta de 3 cajas con cupo 8 → 5, el stock volvía a 20
-- pero los clientes seguían viendo 5 en vez de 8.
--
-- ARREGLO. Al anular una venta cuyo origen es 'mostrador' o 'tienda'
-- (transactions.details->>'source'), cada línea devuelve su cantidad al cupo:
--   sale_quota = LEAST(sale_quota + qty, stock)      (solo si el producto tiene cupo)
-- · El tope es el stock YA restituido: el cupo nunca supera lo que hay.
-- · Las ventas manuales de Finanzas (register_sale, sin 'source') NO descontaron
--   cupo, así que tampoco lo devuelven.
-- · Productos sin cupo (NULL) no cambian.
-- Sin otros cambios: el cuerpo es idéntico al de producción salvo el bloque marcado.
-- Idempotente (CREATE OR REPLACE); la anulación repetida ya salía antes del bucle.
-- ============================================================

CREATE OR REPLACE FUNCTION public.reverse_sale(p_transaction_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_business uuid := public.get_current_business_id();
  v_tx public.transactions%rowtype;
  v_lock date;
  v_line record;
  v_stock numeric;
  v_removed_payments numeric := 0;
  v_restored numeric := 0;
begin
  if v_business is null then
    raise exception 'No hay negocio en contexto' using errcode = '42501';
  end if;
  if not public.has_permission_secure(v_business, 'finanzas.edit') then
    raise exception 'No autorizado: requiere permiso finanzas.edit' using errcode = '42501';
  end if;
  if not public.has_permission_secure(v_business, 'warehouse.move') then
    raise exception 'No autorizado: requiere permiso warehouse.move' using errcode = '42501';
  end if;

  select * into v_tx
  from public.transactions
  where id = p_transaction_id and user_id = v_business
  for update;

  if not found then
    raise exception 'Venta no encontrada en el negocio' using errcode = 'P0002';
  end if;

  if v_tx.status = 'void' then
    return jsonb_build_object(
      'transaction_id', v_tx.id,
      'idempotent', true,
      'currency', v_tx.currency
    );
  end if;

  if not exists (
    select 1 from public.sale_items
    where transaction_id = v_tx.id and user_id = v_business
  ) then
    raise exception 'Esta operación no es una venta de almacén' using errcode = '22023';
  end if;

  select closed_through into v_lock
  from public.period_locks
  where user_id = v_business;

  if v_lock is not null and v_tx.date::date <= v_lock then
    raise exception
      'Período cerrado hasta %. No puedes anular una venta de ese período.',
      to_char(v_lock, 'DD/MM/YYYY')
      using errcode = 'P0010';
  end if;

  perform public.assert_period_open_for_date(v_business, current_date);

  for v_line in
    select product_id, qty, unit_cost
    from public.sale_items
    where transaction_id = v_tx.id and user_id = v_business
    order by product_id
  loop
    select stock into v_stock
    from public.products
    where id = v_line.product_id and user_id = v_business
    for update;

    if not found then
      raise exception 'Producto de la venta no encontrado' using errcode = 'P0002';
    end if;

    update public.products
      set stock = stock + v_line.qty,
          updated_at = now()
      where id = v_line.product_id and user_id = v_business;

    -- NUEVO: las ventas de Mostrador y tienda web descontaron cupo; se devuelve
    -- sin pasar del stock (ya restituido arriba). Sin cupo (NULL) no cambia.
    if coalesce(v_tx.details ->> 'source', '') in ('mostrador', 'tienda') then
      update public.products
        set sale_quota = least(sale_quota + v_line.qty, stock)
        where id = v_line.product_id and user_id = v_business
          and sale_quota is not null;
    end if;

    insert into public.movements (
      product_id, qty, type, user_id, unit_cost, transaction_id, moved_at
    ) values (
      v_line.product_id, v_line.qty, 'in', v_business, v_line.unit_cost, v_tx.id, now()
    );

    perform public.recompute_product_avg_cost(v_line.product_id);
    v_restored := v_restored + v_line.qty;
    v_stock := v_stock + v_line.qty;
  end loop;

  select coalesce(sum(amount), 0) into v_removed_payments
  from public.account_payments
  where transaction_id = v_tx.id and user_id = v_business;

  delete from public.account_payments
  where transaction_id = v_tx.id and user_id = v_business;

  update public.transactions
  set status = 'void',
      paid_amount = 0,
      due_date = null,
      details = coalesce(details, '{}'::jsonb) || jsonb_build_object(
        'sale', true,
        'reversed', true,
        'reversed_at', now(),
        'reversed_by', auth.uid(),
        'reversed_paid_amount', v_tx.paid_amount,
        'removed_payments', v_removed_payments
      )
  where id = v_tx.id and user_id = v_business;

  if v_tx.details ->> 'source' = 'mostrador' and v_tx.document_folio is not null then
    if not exists (
      select 1 from public.transactions t
      where t.user_id = v_business
        and t.document_folio = v_tx.document_folio
        and t.details ->> 'source' = 'mostrador'
        and t.status <> 'void'
    ) then
      update public.transactions
      set status = 'void',
          paid_amount = 0,
          details = coalesce(details, '{}'::jsonb) || jsonb_build_object(
            'reversed', true,
            'reversed_at', now(),
            'reversed_by', auth.uid(),
            'reversed_paid_amount', paid_amount
          )
      where user_id = v_business
        and document_folio = v_tx.document_folio
        and details ->> 'source' = 'mostrador_fx'
        and status <> 'void';
    end if;
  end if;

  return jsonb_build_object(
    'transaction_id', v_tx.id,
    'idempotent', false,
    'restored_qty', v_restored,
    'new_stock', v_stock,
    'currency', v_tx.currency,
    'removed_payments', v_removed_payments
  );
end;
$function$;

NOTIFY pgrst, 'reload schema';
