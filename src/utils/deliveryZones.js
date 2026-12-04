/**
 * Normaliza la entrada de una zona de entrega antes de guardarla.
 * - Recorta municipio y zona (no pueden quedar vacíos).
 * - fee a número finito >= 0.
 * - currency recortada y en MAYÚSCULAS (evita "usd" vs "USD").
 * Lanza Error con mensaje en español si algún campo es inválido.
 */
export function normalizeZoneInput({ municipio, zona, fee, currency } = {}) {
  const m = String(municipio ?? '').trim()
  const z = String(zona ?? '').trim()
  const c = String(currency ?? '').trim().toUpperCase()
  const f = typeof fee === 'number' ? fee : Number(String(fee ?? '').trim())

  if (!m) throw new Error('Indica el municipio')
  if (!z) throw new Error('Indica la zona')
  if (!c) throw new Error('Indica la moneda')
  if (!Number.isFinite(f) || f < 0) throw new Error('El precio debe ser un número mayor o igual a 0')

  return { municipio: m, zona: z, fee: f, currency: c }
}
