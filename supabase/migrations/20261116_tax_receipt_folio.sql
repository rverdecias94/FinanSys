-- Fase D: impuesto opcional + folio de comprobante.
-- Aditiva: tax_*/document_* en transactions + secuencia por negocio.

alter table public.transactions
  add column if not exists tax_rate numeric not null default 0,
  add column if not exists tax_amount numeric not null default 0,
  add column if not exists document_type text,
  add column if not exists external_ref text,
  add column if not exists document_folio text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'transactions_tax_rate_nonneg'
  ) then
    alter table public.transactions
      add constraint transactions_tax_rate_nonneg check (tax_rate >= 0);
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'transactions_tax_amount_nonneg'
  ) then
    alter table public.transactions
      add constraint transactions_tax_amount_nonneg check (tax_amount >= 0);
  end if;
end $$;

comment on column public.transactions.tax_rate is 'Porcentaje de impuesto (0 = oculto en UI Cuba).';
comment on column public.transactions.tax_amount is 'Monto de impuesto; amount guarda el total (base+impuesto).';
comment on column public.transactions.document_type is 'Reserva e-factura (vacío hoy).';
comment on column public.transactions.external_ref is 'Reserva e-factura / ref externa.';
comment on column public.transactions.document_folio is 'Folio correlativo de comprobante PDF.';

create table if not exists public.document_sequences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  receipt_next bigint not null default 1 check (receipt_next >= 1),
  updated_at timestamptz not null default now()
);

alter table public.document_sequences enable row level security;

-- Sin políticas de acceso directo: solo RPC SECURITY DEFINER.
revoke all on public.document_sequences from public, anon, authenticated;

create or replace function public.allocate_receipt_folio(p_transaction_id bigint)
returns text
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_uid uuid;
  v_folio text;
  v_next bigint;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;

  select t.user_id, t.document_folio
    into v_uid, v_folio
  from public.transactions t
  where t.id = p_transaction_id
  for update;

  if v_uid is null then
    raise exception 'transaction not found';
  end if;

  if not has_permission_secure(v_uid, 'finanzas.view') then
    raise exception 'forbidden';
  end if;

  if v_folio is not null and btrim(v_folio) <> '' then
    return v_folio;
  end if;

  insert into public.document_sequences (user_id, receipt_next, updated_at)
  values (v_uid, 1, now())
  on conflict (user_id) do nothing;

  update public.document_sequences
     set receipt_next = receipt_next + 1,
         updated_at = now()
   where user_id = v_uid
   returning receipt_next - 1 into v_next;

  v_folio := 'R-' || lpad(v_next::text, 6, '0');

  update public.transactions
     set document_folio = v_folio
   where id = p_transaction_id;

  return v_folio;
end;
$$;

revoke all on function public.allocate_receipt_folio(bigint) from public, anon;
grant execute on function public.allocate_receipt_folio(bigint) to authenticated;
