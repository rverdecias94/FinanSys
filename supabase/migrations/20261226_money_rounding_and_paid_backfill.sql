-- ECO-06 + ECO-07 (consejo 2026-12). Aplicada en prod el 2026-12-15 (money_rounding_and_paid_backfill).
--
-- ECO-06: transactions.amount es numeric(14,2) pero paid_amount es numeric sin escala.
-- register_counter_sale (venta por peso), accept_store_order, register_sale y
-- register_account_payment insertan el mismo importe sin round(): amount 2.47 vs
-- paid_amount 2.47021 → Ingresos ≠ Caja. En vez de reescribir 4 RPC grandes, un único
-- trigger BEFORE normaliza ambos campos a 2 decimales en cada INSERT/UPDATE.
--
-- ECO-07: 19 filas status='paid' con paid_amount=0 (medido 2026-12-15: 10 gastos y
-- 9 ingresos, ninguna anulada, todas con cuenta). Entran en Ingresos/Gastos pero no en
-- Caja. Backfill paid_amount = amount: el trigger on_transaction_balance_update (UPDATE)
-- ajusta business_balances solo. OJO: la Caja cobrada CAMBIARÁ (ingresos +, gastos −):
-- confirmar con Roberto que esas 19 filas sí se cobraron/pagaron antes de aplicar.

-- 1) Normalización (después del backfill para no depender de ella en el UPDATE).
create or replace function public.normalize_transaction_money()
returns trigger
language plpgsql
as $$
begin
  new.amount := round(new.amount, 2);
  if new.paid_amount is not null then
    new.paid_amount := round(new.paid_amount, 2);
  end if;
  -- ECO-07: una fila pagada siempre mueve la caja por su importe.
  if new.status = 'paid' and coalesce(new.paid_amount, 0) = 0 then
    new.paid_amount := new.amount;
  end if;
  return new;
end;
$$;

-- 2) Backfill de filas existentes (puede chocar con trg_period_lock si alguna cae en un
--    período cerrado: en ese caso abrir el período o excluir esas filas a mano).
update public.transactions
set paid_amount = amount
where status = 'paid' and coalesce(paid_amount, 0) = 0 and amount <> 0;

update public.transactions
set paid_amount = round(paid_amount, 2)
where paid_amount is not null and paid_amount <> round(paid_amount, 2);

-- 3) Trigger (nombre con prefijo "a" para correr antes que el resto de BEFORE).
drop trigger if exists trg_a_normalize_transaction_money on public.transactions;
create trigger trg_a_normalize_transaction_money
  before insert or update on public.transactions
  for each row execute function public.normalize_transaction_money();

-- 4) Candado: sin escala libre y sin pagadas a cero.
alter table public.transactions
  drop constraint if exists transactions_paid_amount_scale,
  drop constraint if exists transactions_paid_has_paid_amount;
alter table public.transactions
  add constraint transactions_paid_amount_scale
    check (paid_amount is null or paid_amount = round(paid_amount, 2)) not valid,
  add constraint transactions_paid_has_paid_amount
    check (status <> 'paid' or coalesce(paid_amount, 0) <> 0 or amount = 0) not valid;
alter table public.transactions validate constraint transactions_paid_amount_scale;
alter table public.transactions validate constraint transactions_paid_has_paid_amount;

-- Medición previa (solo SELECT):
-- select count(*), sum(amount) from transactions where status='paid' and coalesce(paid_amount,0)=0;
-- select count(*) from transactions where paid_amount <> round(paid_amount,2);
