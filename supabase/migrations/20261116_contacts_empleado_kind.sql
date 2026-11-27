-- Fase C: contactos tipo empleado (nómina lite vía recurrentes).

alter table public.contacts drop constraint if exists contacts_kind_check;

alter table public.contacts
  add constraint contacts_kind_check
  check (kind in ('cliente', 'proveedor', 'ambos', 'empleado'));

comment on column public.contacts.kind is
  'cliente | proveedor | ambos | empleado (sueldos recurrentes; no es acceso al sistema)';
