/**
 * Datos extra que algunas intenciones del Asistente necesitan además del
 * snapshot (fase 3 del chat híbrido). Se cargan solo para esa intención.
 */
import { getMonthlySummary, isFxCategory } from '@/services/finanzas'
import { getExchangeRates } from '@/services/exchangeRates'
import { getCashRadar } from '@/services/cashRadar'

const RADAR_HORIZONS = [15, 30, 60, 90]

/** Horizonte del Radar según el plan: Negocio solo 15 días; Élite 15/30/60/90. */
export function radarHorizon(requestedDays, isElite) {
  if (!isElite) {
    const note = requestedDays && requestedDays > 15
      ? 'En tu plan el Radar mira 15 días; con Élite llega a 90.'
      : null
    return { days: 15, note }
  }
  if (!requestedDays) return { days: 30, note: null }
  const days = RADAR_HORIZONS.find((h) => h >= requestedDays) || 90
  const note = requestedDays > 90 ? 'El Radar mira como máximo 90 días.' : null
  return { days, note }
}

/** Quita las categorías mecánicas de cambio de moneda del resumen. */
function withoutFxCategories(summary) {
  const out = {}
  for (const kind of ['income', 'expense']) {
    const byCategory = {}
    for (const [cat, amounts] of Object.entries(summary?.[kind]?.byCategory || {})) {
      if (!isFxCategory(cat)) byCategory[cat] = amounts
    }
    out[kind] = { byCurrency: summary?.[kind]?.byCurrency || {}, byCategory }
  }
  return out
}

/**
 * @param {{ intent: string, params: object }} match
 * @param {{ userId?: string, businessId?: string, baseCurrency?: string, isElite?: boolean }} ctx
 * @returns {Promise<object|null>} null si la intención no necesita datos extra
 */
export async function loadIntentData(match, ctx = {}) {
  const { userId, businessId, baseCurrency, isElite } = ctx
  switch (match?.intent) {
    case 'gastos_por_categoria': {
      const { year, month } = match.params
      const summary = await getMonthlySummary(userId, businessId, year, month)
      return { monthSummary: withoutFxCategories(summary) }
    }
    case 'convertir': {
      if (!baseCurrency) return null
      const rates = await getExchangeRates(userId, businessId)
      return { rates: rates || {}, baseCurrency }
    }
    case 'proyeccion_caja': {
      const { days, note } = radarHorizon(match.params?.days, isElite)
      const radar = await getCashRadar({
        userId,
        businessId,
        baseCurrency: match.params?.currency || baseCurrency || 'USD',
        horizonDays: days,
      })
      return { radar, horizonNote: note }
    }
    default:
      return null
  }
}
