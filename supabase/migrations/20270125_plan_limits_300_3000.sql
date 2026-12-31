-- Cupos de movimientos de caja al mes: Inicial 150 -> 300, Negocio 1500 -> 3000 (Élite sigue sin límite).
-- Aplicar DESPUÉS de que los saldos lean más de 1.000 movimientos. Idempotente.
UPDATE public.plans SET limits = jsonb_set(limits, '{monthly_transactions}', '300') WHERE id = 'free';
UPDATE public.plans SET limits = jsonb_set(limits, '{monthly_transactions}', '3000') WHERE id = 'premium';
