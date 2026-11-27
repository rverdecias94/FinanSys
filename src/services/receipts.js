import { supabase } from '@/config/supabase'
import { getEffectiveUserId } from '@/services/team'

/**
 * Asigna folio correlativo (RPC) si el movimiento aún no tiene document_folio.
 * Idempotente: si ya hay folio, lo devuelve.
 */
export async function ensureReceiptFolio(transactionId, userId, businessId) {
  if (!transactionId) throw new Error('transactionId requerido')
  getEffectiveUserId(userId, businessId) // valida contexto de negocio en cliente
  const { data, error } = await supabase.rpc('allocate_receipt_folio', {
    p_transaction_id: Number(transactionId),
  })
  if (error) throw error
  return data
}
