-- ============================================================================
-- Fase F — Informe de Recepción (IR): datos del documento del proveedor,
-- transportista, firmantes y cantidad «según documento» por línea.
-- ============================================================================
-- Aditiva e idempotente. NO cambia stock ni WAC (post_warehouse_document
-- intacto). Sin esta migración la app sigue funcionando: oculta los campos
-- nuevos y el IR imprime solo lo recibido.
--
-- Nota: create_warehouse_document gana 4 parámetros OPCIONALES al final. Se
-- elimina la firma anterior (7 params) para no dejar dos sobrecargas que hagan
-- ambigua la llamada RPC por nombre; create_count_adjustment (7 args
-- posicionales) sigue resolviendo contra la nueva firma gracias a los defaults.
-- ============================================================================

-- 1) Columnas del comprobante ------------------------------------------------
alter table public.warehouse_documents
  add column if not exists supplier_doc_type text,
  add column if not exists carrier_name text,
  add column if not exists delivered_by_name text,
  add column if not exists received_by_name text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'warehouse_documents_supplier_doc_type_chk'
  ) then
    alter table public.warehouse_documents
      add constraint warehouse_documents_supplier_doc_type_chk
      check (supplier_doc_type is null
             or supplier_doc_type in ('invoice', 'delivery_note', 'contract', 'other'));
  end if;
end $$;

comment on column public.warehouse_documents.supplier_doc_type is
  'Documento que ampara la entrega: invoice | delivery_note | contract | other. El número va en source_ref.';
comment on column public.warehouse_documents.carrier_name is 'Transportista (IR).';
comment on column public.warehouse_documents.delivered_by_name is 'Quien entrega (IR).';
comment on column public.warehouse_documents.received_by_name is 'Quien recibe / jefe de almacén (IR).';

-- 2) Cantidad según el documento del proveedor, por línea ---------------------
alter table public.warehouse_document_lines
  add column if not exists qty_documented numeric;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'warehouse_document_lines_qty_documented_chk'
  ) then
    alter table public.warehouse_document_lines
      add constraint warehouse_document_lines_qty_documented_chk
      check (qty_documented is null or qty_documented >= 0);
  end if;
end $$;

comment on column public.warehouse_document_lines.qty_documented is
  'Cantidad que dice el documento del proveedor (IR); qty = lo físicamente recibido. NULL = no informado.';

-- 3) create_warehouse_document con los campos nuevos (opcionales) --------------
drop function if exists public.create_warehouse_document(text, jsonb, text, text, text, text, boolean);

create or replace function public.create_warehouse_document(
  p_doc_type text,
  p_lines jsonb,
  p_partner_name text default null,
  p_reason_code text default null,
  p_notes text default null,
  p_source_ref text default null,
  p_require_approval boolean default false,
  p_supplier_doc_type text default null,
  p_carrier_name text default null,
  p_delivered_by_name text default null,
  p_received_by_name text default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_business uuid := public.get_current_business_id();
  v_doc_id bigint;
  v_number text;
  v_prefix text;
  v_status text := 'draft';
  v_line jsonb;
  v_qty numeric;
  v_product_id bigint;
begin
  if not public.has_permission_secure(v_business, 'warehouse.move') then
    raise exception 'No autorizado: requiere permiso warehouse.move' using errcode = '42501';
  end if;

  if p_doc_type not in ('receipt','issue','adjustment','transfer','count','return','quick_in','quick_out') then
    raise exception 'Tipo de documento invalido' using errcode = '22023';
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Se requiere al menos una línea' using errcode = '22023';
  end if;

  if p_doc_type = 'adjustment' and (p_reason_code is null or trim(p_reason_code) = '') then
    raise exception 'El ajuste requiere un motivo' using errcode = '22023';
  end if;

  if p_supplier_doc_type is not null
     and p_supplier_doc_type not in ('invoice', 'delivery_note', 'contract', 'other') then
    raise exception 'Tipo de documento del proveedor invalido' using errcode = '22023';
  end if;

  perform public.ensure_warehouse_reason_codes();

  v_prefix := case p_doc_type
    when 'receipt' then 'REC'
    when 'issue' then 'SAL'
    when 'adjustment' then 'AJU'
    when 'transfer' then 'TRF'
    when 'count' then 'CNT'
    when 'return' then 'DEV'
    else 'ALM'
  end;

  v_number := public.next_warehouse_doc_number(v_prefix);
  if p_require_approval then
    v_status := 'pending_approval';
  end if;

  insert into public.warehouse_documents (
    user_id, doc_type, doc_number, status, partner_name, reason_code, notes, source_ref, created_by,
    supplier_doc_type, carrier_name, delivered_by_name, received_by_name
  ) values (
    v_business, p_doc_type, v_number, v_status, p_partner_name, p_reason_code, p_notes, p_source_ref, auth.uid(),
    nullif(trim(p_supplier_doc_type), ''),
    nullif(trim(p_carrier_name), ''),
    nullif(trim(p_delivered_by_name), ''),
    nullif(trim(p_received_by_name), '')
  ) returning id into v_doc_id;

  for v_line in select * from jsonb_array_elements(p_lines)
  loop
    v_product_id := (v_line->>'product_id')::bigint;
    v_qty := (v_line->>'qty')::numeric;
    if v_product_id is null or v_qty is null or v_qty <= 0 then
      raise exception 'Línea inválida (product_id/qty)' using errcode = '22023';
    end if;
    if not exists (select 1 from public.products p where p.id = v_product_id and p.user_id = v_business) then
      raise exception 'Producto % no pertenece al negocio', v_product_id using errcode = 'P0002';
    end if;

    insert into public.warehouse_document_lines (
      document_id, product_id, qty, unit_cost, lot_text, serial_text,
      location_text, location_to_text, notes, qty_documented
    ) values (
      v_doc_id,
      v_product_id,
      v_qty,
      nullif(v_line->>'unit_cost', '')::numeric,
      nullif(v_line->>'lot_text', ''),
      nullif(v_line->>'serial_text', ''),
      nullif(v_line->>'location_text', ''),
      nullif(v_line->>'location_to_text', ''),
      nullif(v_line->>'notes', ''),
      nullif(v_line->>'qty_documented', '')::numeric
    );
  end loop;

  return jsonb_build_object(
    'document_id', v_doc_id,
    'doc_number', v_number,
    'status', v_status,
    'doc_type', p_doc_type
  );
end;
$$;

revoke all on function public.create_warehouse_document(text, jsonb, text, text, text, text, boolean, text, text, text, text) from public;
revoke all on function public.create_warehouse_document(text, jsonb, text, text, text, text, boolean, text, text, text, text) from anon;
grant execute on function public.create_warehouse_document(text, jsonb, text, text, text, text, boolean, text, text, text, text) to authenticated;
