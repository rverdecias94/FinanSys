import { MutationObserver } from '@tanstack/react-query'
import { POS_SALE_CREATE_KEY } from '@/offline/mutationDefaults'
import { getFailedPosSales } from '@/offline/posFailedSales'

/**
 * Reintenta una venta de la bandeja re-encolándola con el MISMO client_uuid (la RPC es idempotente:
 * si el stock ya se corrigió entra una sola vez, y si ya estaba registrada no se duplica).
 * Sin reintentos de red (`retry:false`): si falla por red lanza y la venta SIGUE en la bandeja.
 * Si prospera, el onSuccess de los defaults la saca de la bandeja; si el servidor la rechaza otra vez,
 * el onError de los defaults actualiza el motivo.
 */
export async function retryFailedPosSale(queryClient, clientUuid) {
  const entry = getFailedPosSales().find((f) => f.clientUuid === clientUuid)
  if (!entry) return null
  const observer = new MutationObserver(queryClient, { mutationKey: POS_SALE_CREATE_KEY, retry: false })
  return observer.mutate(entry.vars)
}
