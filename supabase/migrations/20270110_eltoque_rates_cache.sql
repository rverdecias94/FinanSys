-- Caché compartida (todos los negocios) de las tasas de El Toque, una fila por día
-- de Cuba. La Edge Function `eltoque-rates` la lee/escribe con service_role; la
-- app nunca toca la tabla (RLS activo y sin políticas = sin acceso desde el cliente).
create table if not exists public.eltoque_rates_cache (
  day date primary key,                 -- día de Cuba (America/Havana) en que se consultó
  rates jsonb not null,                 -- { USD: 970, EUR: 1015, MLC: 18.13, ... } CUP por 1 unidad
  source_date date,                     -- fecha que informa El Toque
  source_time text,                     -- hh:mm:ss que informa El Toque
  fetched_at timestamptz not null default now()
);

alter table public.eltoque_rates_cache enable row level security;
revoke all on public.eltoque_rates_cache from anon, authenticated;
