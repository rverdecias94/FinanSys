// Fidelización de clientes (plan Élite). Lógica pura: sin Supabase ni React.
// Diseño: docs/superpowers/specs/2027-01-02-fidelizacion-clientes-design.md
//
// Un grupo de cliente (VIP, Mayorista, Frecuente…) tiene un % de descuento que se aplica en el
// Mostrador al cliente que lo tiene asignado. El motor SOLO SUGIERE subir/bajar de nivel por la
// conducta de los últimos 90 días; nunca cambia el nivel solo.

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100

export const MAX_DISCOUNT_PCT = 90

/** % de descuento efectivo de un grupo: 0–90; 0 si el grupo no aplica (inactivo, nulo o ≤ 0). */
export function discountPctOf(group) {
  if (!group || group.active === false) return 0
  const p = Number(group.discount_pct)
  if (!Number.isFinite(p) || p <= 0) return 0
  return Math.min(MAX_DISCOUNT_PCT, p)
}

/**
 * Aplica el % a cada línea del ticket: neto = round(unit_price·(1−pct/100), 2), nunca < 0.
 * Guarda el precio normal en `list_price` para poder mostrar el descuento. Sin % (0), devuelve
 * las líneas tal cual (sin `list_price`), así el Mostrador funciona igual que hoy.
 */
export function applyLoyaltyToLines(lines, pct) {
  const p = Number(pct) || 0
  if (!(p > 0)) return lines || []
  const f = 1 - Math.min(MAX_DISCOUNT_PCT, p) / 100
  return (lines || []).map((l) => {
    const list = Number(l.unit_price) || 0
    const net = Math.max(0, round2(list * f))
    const qty = Number(l.quantity) || 0
    return { ...l, list_price: list, unit_price: net, amount: round2(net * qty), loyalty_pct: p }
  })
}

/** Descuento aplicado por moneda: [{ currency, amount }] (list − net, por línea), solo > 0. */
export function loyaltyDiscountTotals(lines) {
  const by = {}
  for (const l of lines || []) {
    if (l.list_price == null) continue
    const qty = Number(l.quantity) || 0
    const diff = (Number(l.list_price) - Number(l.unit_price)) * qty
    if (diff > 0) by[l.currency] = (by[l.currency] || 0) + diff
  }
  return Object.entries(by)
    .map(([currency, amount]) => ({ currency, amount: round2(amount) }))
    .filter((d) => d.amount > 0)
}

/** Nivel de un grupo para ordenarlos (por % de descuento; desempata quien llame con `sort`). */
export function groupLevel(group) {
  return Number(group?.discount_pct) || 0
}

/** Grupo asignado de un cliente entre los grupos del negocio (por id). Null si no está o no existe. */
export function resolveGroup(groupId, groups) {
  if (!groupId || !Array.isArray(groups)) return null
  return groups.find((g) => String(g.id) === String(groupId)) || null
}

/** Etiqueta de reconocimiento = nombre del grupo (un grupo con 0 % reconoce sin descontar). */
export function recognitionLabel(group) {
  const n = String(group?.name || '').trim()
  return n || null
}

/**
 * ¿El cliente cumple los umbrales de un grupo? `spend90` = { moneda: importe } de los últimos 90 días,
 * `visits90` = días distintos con compra. Nunca se suman monedas: el gasto se compara en la
 * `spend_currency` del grupo. Un grupo SIN ningún umbral no se "alcanza" por conducta (false).
 */
export function meetsThresholds(group, { spend90 = {}, visits90 = 0 } = {}) {
  if (!group) return false
  const spendReq = Number(group.min_spend_90d)
  const visitsReq = Number(group.min_visits_90d)
  const hasSpend = Number.isFinite(spendReq) && spendReq > 0
  const hasVisits = Number.isFinite(visitsReq) && visitsReq > 0
  if (!hasSpend && !hasVisits) return false
  if (hasSpend) {
    const cur = String(group.spend_currency || '').toUpperCase()
    const got = Number(spend90?.[cur]) || 0
    if (got < spendReq) return false
  }
  if (hasVisits && (Number(visits90) || 0) < visitsReq) return false
  return true
}

/**
 * Sugerencia de nivel para un cliente según su conducta de 90 días. Solo mira grupos `auto_adjust`;
 * los manuales (p. ej. Mayorista) nunca se sugieren ni se bajan. NUNCA aplica el cambio: solo sugiere.
 *
 * → { kind: 'up' | 'down' | 'none', group, current }
 *   - `up`: alcanza un grupo más alto que el asignado (o no tiene) → `group` = a dónde subir.
 *   - `down`: su grupo asignado es `auto_adjust` y ya NO cumple sus propios umbrales (histéresis) →
 *     `group` = el mejor grupo que sí alcanza (puede ser null = quitarle el grupo).
 *   - `none`: no hay sugerencia.
 */
export function suggestTier({ spend90, visits90 } = {}, groups = [], assignedGroupId = null) {
  const auto = (groups || []).filter((g) => g && g.active !== false && g.auto_adjust)
  const current = resolveGroup(assignedGroupId, groups)
  const qualified = auto
    .filter((g) => meetsThresholds(g, { spend90, visits90 }))
    .sort((a, b) => groupLevel(b) - groupLevel(a) || (Number(a.sort) || 0) - (Number(b.sort) || 0))
  const best = qualified[0] || null
  const currentLevel = current ? groupLevel(current) : -1
  const bestLevel = best ? groupLevel(best) : -1

  if (best && bestLevel > currentLevel) return { kind: 'up', group: best, current }
  if (current && current.auto_adjust && !meetsThresholds(current, { spend90, visits90 })) {
    if (!best || bestLevel < currentLevel) return { kind: 'down', group: best, current }
  }
  return { kind: 'none', group: null, current }
}

/** Grupos sugeridos de arranque que ofrece la UI (se crean como plantillas editables). */
export const DEFAULT_GROUPS = [
  { name: 'Frecuente', discount_pct: 5, auto_adjust: true, min_visits_90d: 6, sort: 1 },
  { name: 'VIP', discount_pct: 10, auto_adjust: true, min_visits_90d: 12, sort: 2 },
  { name: 'Mayorista', discount_pct: 15, auto_adjust: false, sort: 3 },
]
