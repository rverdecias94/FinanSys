-- Contactos: sitio web y dirección (opcionales). No toca RLS ni triggers existentes.
alter table public.contacts
  add column if not exists website text,
  add column if not exists address text;

comment on column public.contacts.website is 'Sitio web del contacto (opcional, http/https).';
comment on column public.contacts.address is 'Dirección del contacto (opcional, texto corto, puede tener saltos de línea).';
