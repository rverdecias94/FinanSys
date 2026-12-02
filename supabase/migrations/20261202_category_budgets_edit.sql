create or replace function public.update_category_budget(
  p_budget_id bigint,
  p_category text,
  p_currency_code text,
  p_month date,
  p_amount numeric,
  p_enabled boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_business uuid := public.get_current_business_id();
  v_month date;
  v_category text := btrim(coalesce(p_category, ''));
  v_currency text := upper(btrim(coalesce(p_currency_code, '')));
  v_row public.category_budgets%rowtype;
begin
  if v_business is null then
    raise exception 'No hay negocio en contexto' using errcode = '42501';
  end if;
  if not public.has_permission_secure(v_business, 'config.edit') then
    raise exception 'No autorizado: requiere permiso config.edit' using errcode = '42501';
  end if;
  if p_budget_id is null or v_category = '' or v_currency = '' or p_month is null then
    raise exception 'Completa categoría, moneda, mes y límite' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'El límite debe ser mayor que cero' using errcode = '22023';
  end if;

  v_month := date_trunc('month', p_month)::date;

  update public.category_budgets
  set category = v_category,
      currency_code = v_currency,
      month = v_month,
      amount = round(p_amount, 2),
      is_enabled = coalesce(p_enabled, true),
      updated_at = now()
  where id = p_budget_id
    and user_id = v_business
  returning * into v_row;

  if not found then
    raise exception 'Límite mensual no encontrado' using errcode = 'P0002';
  end if;

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.update_category_budget(bigint, text, text, date, numeric, boolean) from public;
revoke all on function public.update_category_budget(bigint, text, text, date, numeric, boolean) from anon;
grant execute on function public.update_category_budget(bigint, text, text, date, numeric, boolean) to authenticated;

-- ROLLBACK:
-- drop function if exists public.update_category_budget(bigint, text, text, date, numeric, boolean);
