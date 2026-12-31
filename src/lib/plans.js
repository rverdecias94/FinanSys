/** Nombres comerciales (IDs internos: free / premium / ultra). */
export const PLAN_LABEL = {
  free: 'Inicial',
  premium: 'Negocio',
  ultra: 'Élite',
}

export const ANNUAL_DISCOUNT_PCT = 20

/** Fallback de precios mensuales USD (fuente real: plans.pricing en BD). */
export const PLAN_MONTHLY_PRICE = {
  free: 0,
  premium: 10,
  ultra: 20,
}

/**
 * Dispositivos con la cuenta del titular abierta a la vez.
 * Copia de `security_settings.cap_*` (la fuente real, que el cliente no puede leer por plan):
 * si se cambia el tope en el panel de admin, actualizar también aquí.
 */
export const PLAN_DEVICES = {
  free: 1,
  premium: 2,
  ultra: 5,
}

export function planLabel(planId) {
  return PLAN_LABEL[planId] || planId || '—'
}

/** Etiqueta de UI con prefijo "Plan …" (Inicial / Negocio / Élite). */
export function planDisplayName(planId) {
  const label = planLabel(planId)
  if (!label || label === '—') return 'Plan'
  return label.startsWith('Plan ') ? label : `Plan ${label}`
}

export function isPaidPlanId(planId) {
  return planId === 'premium' || planId === 'ultra'
}

export function annualTotalFromMonthly(monthly) {
  const m = Number(monthly) || 0
  return Math.round(m * 12 * (1 - ANNUAL_DISCOUNT_PCT / 100))
}

export function annualMonthlyEquivalent(monthly) {
  const m = Number(monthly) || 0
  return Math.round(m * (1 - ANNUAL_DISCOUNT_PCT / 100))
}

/**
 * Resuelve precio de un plan/ciclo usando pricing de BD o fallback comercial.
 * @param {object|null} pricingRow — plans.pricing
 * @param {'monthly'|'annual'|string} cycle
 * @param {string} planId
 */
export function resolvePlanPrice(pricingRow, cycle, planId) {
  const monthlyFallback = PLAN_MONTHLY_PRICE[planId] ?? 0
  const monthly = Number(pricingRow?.monthly)
  const baseMonthly = Number.isFinite(monthly) ? monthly : monthlyFallback

  if (cycle === 'annual') {
    const annual = Number(pricingRow?.annual)
    if (Number.isFinite(annual)) return annual
    return annualTotalFromMonthly(baseMonthly)
  }

  return baseMonthly
}
