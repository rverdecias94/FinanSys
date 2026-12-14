-- Quita el permiso huérfano inventory.move del catálogo.
-- P1.4 (20260618) ya había dejado de exigirlo en las políticas RLS de inventory_items; hoy ninguna política
-- ni función SQL lo usa (verificado 2026-12-14) y el frontend tampoco. role_permissions lo referencia con
-- ON DELETE CASCADE, así que se retira solo de los roles de sistema (Administrador y Editor).
-- Va después de las migraciones antiguas que lo insertaban: al reconstruir la BD, esta es la que gana.
DELETE FROM public.permissions WHERE code = 'inventory.move';

NOTIFY pgrst, 'reload schema';
