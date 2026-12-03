-- ============================================================
-- Realtime para catalog_orders
-- Fecha: 2026-12-03
-- ============================================================
-- La tabla no estaba en la publicación supabase_realtime, por lo que
-- NINGUNA suscripción postgres_changes recibía eventos (ni catálogo ni
-- tienda). Se añade aquí. La entrega respeta RLS: la política
-- catalog_orders_owner_read (business_id = auth.uid()) permite al dueño
-- recibir sus propias inserciones.
-- ============================================================

ALTER PUBLICATION supabase_realtime ADD TABLE public.catalog_orders;
