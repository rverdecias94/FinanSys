import { supabase } from '@/config/supabase'

/**
 * Tasas de El Toque (CUP por 1 unidad) vía Edge Function `eltoque-rates`.
 * El servidor guarda una caché diaria compartida: solo la primera consulta del día
 * llega a la API; las demás devuelven lo guardado.
 *
 * @returns {Promise<{ rates: Record<string, number>, source: 'api'|'cache'|'stale',
 *   stale: boolean, sourceDate: string|null, sourceTime: string|null }>}
 */
export async function fetchEltoqueRates() {
  const { data, error } = await supabase.functions.invoke('eltoque-rates', { body: {} })
  if (error) throw new Error('No se pudieron consultar las tasas de El Toque')
  if (!data?.ok || !data.rates) throw new Error(data?.error || 'No hay tasas disponibles')
  return {
    rates: data.rates,
    source: data.source,
    stale: Boolean(data.stale),
    sourceDate: data.source_date || null,
    sourceTime: data.source_time || null,
  }
}

/** Texto de estado para mostrar en la vista. */
export function eltoqueStatusText(info) {
  if (!info) return ''
  const when = [info.sourceDate, info.sourceTime?.slice(0, 5)].filter(Boolean).join(' ')
  if (info.stale) return `No se pudo actualizar desde El Toque; se muestran las últimas tasas guardadas${when ? ` (${when})` : ''}.`
  const origin = info.source === 'api' ? 'Tasas actualizadas desde El Toque' : 'Tasas de El Toque obtenidas'
  return `${origin}${when ? ` (${when})` : ''}.`
}
