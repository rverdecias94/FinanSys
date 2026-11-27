-- Frecuencia diaria en plantillas recurrentes.

alter table public.recurring_transactions
  drop constraint if exists recurring_transactions_frequency_check;

alter table public.recurring_transactions
  add constraint recurring_transactions_frequency_check
  check (frequency in ('daily', 'weekly', 'biweekly', 'monthly', 'yearly'));

create or replace function public.advance_recurring_date(p_date date, p_frequency text)
returns date
language sql
immutable
set search_path to 'public', 'pg_temp'
as $$
  select case p_frequency
    when 'daily'    then (p_date + interval '1 day')::date
    when 'weekly'   then (p_date + interval '7 days')::date
    when 'biweekly' then (p_date + interval '14 days')::date
    when 'monthly'  then (p_date + interval '1 month')::date
    when 'yearly'   then (p_date + interval '1 year')::date
    else p_date
  end;
$$;