-- Recibir mercancía ahora sella la tasa del día (como el Movimiento rápido).
-- No se toca post_warehouse_document (larga y sensible): una RPC pequeña sella, tras postear,
-- fx_units_per_base en las ENTRADAS del documento que aún no lo tengan. No altera costo ni stock.
-- Solo el titular/miembro con warehouse.move, sobre documentos de su negocio. Idempotente.
CREATE OR REPLACE FUNCTION public.stamp_document_fx(p_doc_id bigint, p_fx numeric)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_business uuid := public.get_current_business_id();
  v_count integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;
  IF NOT public.has_permission_secure(v_business, 'warehouse.move') THEN
    RAISE EXCEPTION 'No autorizado: requiere permiso warehouse.move' USING ERRCODE = '42501';
  END IF;
  IF p_fx IS NULL OR p_fx <= 0 THEN
    RAISE EXCEPTION 'Tasa inválida' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.warehouse_documents d WHERE d.id = p_doc_id AND d.user_id = v_business) THEN
    RAISE EXCEPTION 'Documento no encontrado' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.movements
  SET fx_units_per_base = p_fx
  WHERE document_id = p_doc_id
    AND user_id = v_business
    AND type = 'in'
    AND fx_units_per_base IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.stamp_document_fx(bigint, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.stamp_document_fx(bigint, numeric) TO authenticated;

NOTIFY pgrst, 'reload schema';
