-- get_store.payment ahora incluye `business_id`: el cliente anónimo lo necesita para subir el
-- comprobante a la carpeta `payment-proofs/{business_id}/...` (la política de Storage la exige).
-- Solo se expone cuando el negocio acepta transferencias (hay tarjeta). Parche sobre la
-- definición vigente (idempotente; falla si no encuentra el ancla).
DO $patch$
DECLARE
  v_def text;
  v_new text;
BEGIN
  v_def := pg_get_functiondef('public.get_store(text)'::regprocedure);
  IF v_def LIKE '%''business_id'', settings.user_id%' THEN
    RETURN;
  END IF;
  v_new := regexp_replace(
    v_def,
    '''card_number'',\s*settings\.store_card_number,',
    '''business_id'', settings.user_id, ''card_number'', settings.store_card_number,'
  );
  IF v_new = v_def THEN RAISE EXCEPTION 'patch get_store: ancla card_number no encontrada'; END IF;
  EXECUTE v_new;
END
$patch$;
