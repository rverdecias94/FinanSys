-- Datos de empleado (nómina lite): carnet, cargo, fecha ingreso, etc. en JSON.
-- Misma fila `contacts` con kind='empleado'; no duplica RRHH completo.

alter table public.contacts
  add column if not exists profile jsonb not null default '{}'::jsonb;

comment on column public.contacts.profile is
  'Datos extendidos (empleado: document_id, job_title, department, hire_date, base_salary, address, bank_account).';