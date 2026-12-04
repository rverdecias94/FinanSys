/**
 * Helpers puros para el carrito de la tienda pública.
 * No tocan red ni estado: reciben datos y devuelven la vista calculada.
 */

/**
 * Agrupa las zonas de entrega del negocio por municipio y resuelve la zona elegida.
 * @param {{ zones?: Array, municipio?: string, zonaId?: string }} args
 * @returns {{
 *   municipios: string[],
 *   zonasForMunicipio: { id: string, zona: string, fee: number, currency: string }[],
 *   selected: { fee: number, currency: string, label: string } | null,
 *   consultar: boolean,
 * }}
 */
export function buildDeliverySummary({ zones = [], municipio = '', zonaId = '' } = {}) {
  const list = Array.isArray(zones) ? zones : []

  // Municipios únicos, en orden alfabético (robusto aunque la fuente no venga ordenada).
  const municipios = [...new Set(list.map((z) => z?.municipio).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, 'es', { sensitivity: 'base' }),
  )

  const zonasForMunicipio = list
    .filter((z) => z?.municipio === municipio)
    .map((z) => ({ id: String(z.id), zona: z.zona, fee: z.fee, currency: z.currency }))

  let selected = null
  if (zonaId) {
    const z = list.find((zone) => String(zone.id) === String(zonaId))
    if (z) {
      selected = { fee: z.fee, currency: z.currency, label: `${z.municipio} — ${z.zona}` }
    }
  }

  return { municipios, zonasForMunicipio, selected, consultar: selected === null }
}

/**
 * Construye las líneas del total del carrito. La mensajería SIEMPRE es una
 * línea propia en su moneda; nunca se funde con el subtotal del producto,
 * aunque coincidan la moneda (productos y envío pueden diferir).
 * @param {{ productTotals?: Record<string, number>, shipping?: { fee: number, currency: string } | null }} args
 * @returns {{ lines: { currency: string, amount: number, kind: 'product' | 'shipping' }[] }}
 */
export function cartTotals({ productTotals = {}, shipping = null } = {}) {
  const lines = Object.entries(productTotals).map(([currency, amount]) => ({
    currency,
    amount,
    kind: 'product',
  }))

  if (shipping && Number.isFinite(shipping.fee) && shipping.currency) {
    lines.push({ currency: shipping.currency, amount: shipping.fee, kind: 'shipping' })
  }

  return { lines }
}
