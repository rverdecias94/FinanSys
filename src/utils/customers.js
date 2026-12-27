// Clientes (plan Élite): reglas puras. La base devuelve números; aquí se clasifican y se explican.
import { normalizeSearch } from '@/utils/textSearch'

export const MIN_VISITS_FOR_RHYTHM = 3
export const MIN_LOST_DAYS = 15
export const DEFAULT_LOST_DAYS = 45
export const NEW_CUSTOMER_DAYS = 30

const DAY_MS = 86_400_000
const dayNumber = (ymd) => Date.parse(`${String(ymd).slice(0, 10)}T00:00:00Z`) / DAY_MS

/** Días de calendario entre dos fechas «YYYY-MM-DD» (nunca negativo). */
export function daysBetween(from, to) {
  const n = dayNumber(to) - dayNumber(from)
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0
}

export const daysText = (n) => (n === 1 ? '1 día' : `${n} días`)

export function lastSeenText(days) {
  if (days === 0) return 'hoy'
  if (days === 1) return 'ayer'
  return `hace ${daysText(days)}`
}

/**
 * ¿Sigue viniendo? Con 3 visitas o más manda su propio ritmo (el doble, mínimo 15 días);
 * con 1 o 2 aún no se conoce y se avisa a los 45 días. `reason` lo explica con sus números.
 */
export function customerStatus(customer, today) {
  const days = daysBetween(customer.last, today)
  const knowsRhythm = Number(customer.visits) >= MIN_VISITS_FOR_RHYTHM && Number(customer.rhythm) > 0
  const limit = knowsRhythm ? Math.max(MIN_LOST_DAYS, 2 * Number(customer.rhythm)) : DEFAULT_LOST_DAYS
  const habit = knowsRhythm
    ? `Suele comprar cada ${daysText(Math.max(1, Math.round(Number(customer.rhythm))))}`
    : 'Aún no sabemos cada cuánto compra'
  if (days > limit) {
    return { code: 'lost', days, limit, reason: `${habit}; lleva ${daysText(days)} sin venir.` }
  }
  const code = daysBetween(customer.first, today) <= NEW_CUSTOMER_DAYS ? 'new' : 'active'
  return { code, days, limit, reason: `${habit}. Última compra: ${lastSeenText(days)}.` }
}

/** Monedas presentes, de la que usan más clientes a la que menos. */
export function currenciesOf(customers) {
  const count = new Map()
  for (const c of customers || []) {
    for (const cur of Object.keys(c.totals || {})) count.set(cur, (count.get(cur) || 0) + 1)
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([cur]) => cur)
}

export const totalIn = (customer, currency) => Number(customer.totals?.[currency]) || 0

/** Importes por moneda, el mayor primero solo dentro de su moneda: nunca se suman ni comparan entre sí. */
export function moneyEntries(map, firstCurrency) {
  return Object.entries(map || {})
    .map(([currency, amount]) => ({ currency, amount: Number(amount) || 0 }))
    .filter((e) => e.amount !== 0)
    .sort((a, b) => (b.currency === firstCurrency) - (a.currency === firstCurrency) || a.currency.localeCompare(b.currency))
}

/** Añade `status` y aplica filtro, búsqueda y orden por lo comprado en `currency`. */
export function filterCustomers(customers, { filter = 'all', currency, search = '', today }) {
  const q = normalizeSearch(search)
  const digits = search.replace(/\D/g, '')
  return (customers || [])
    .map((c) => ({ ...c, status: customerStatus(c, today) }))
    .filter((c) => filter === 'all' || c.status.code === filter)
    .filter((c) => !q
      || normalizeSearch(c.name).includes(q)
      || (digits.length >= 3 && String(c.phone || '').includes(digits)))
    .sort((a, b) => totalIn(b, currency) - totalIn(a, currency)
      || String(b.last).localeCompare(String(a.last))
      || String(a.name).localeCompare(String(b.name)))
}

/** Mensaje escrito para que el titular lo revise y lo envíe. */
export function customerMessage(customer, { businessName, lost = false } = {}) {
  const hello = `Hola${customer.name ? ` ${customer.name}` : ''}, te escribo${businessName ? ` de ${businessName}` : ''}.`
  return lost ? `${hello} Hace tiempo que no te vemos. ¿Necesitas algo?` : hello
}

/** Enlace wa.me con el mensaje, o null si no hay un teléfono válido (`phone` = llave internacional). */
export function customerWhatsappUrl(customer, options) {
  if (!customer?.phone) return null
  return `https://wa.me/${customer.phone}?text=${encodeURIComponent(customerMessage(customer, options))}`
}
