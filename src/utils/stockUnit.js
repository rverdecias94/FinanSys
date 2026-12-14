/**
 * Unidad de trabajo del producto (stock, costo y precio = misma cosa).
 *
 * `unit` es la única unidad independiente (la pieza suelta). Las medidas a granel
 * (`measure: true`: kg, lb, litro) tampoco agrupan piezas y admiten decimales.
 * Todas las demás (caja, saco, parle…) son «empaquetadas»: agrupan N piezas y habilitan el campo
 * `units_per_box` (la columna conserva su nombre; la UI lo llama «Unidades por …»).
 *
 * Para añadir una unidad basta una línea aquí: la BD solo exige un valor
 * snake_case (ver migración 20261212_stock_unit_open_values.sql).
 * Las más comunes van primero: es el orden del selector.
 */
export const STOCK_UNITS = [
  { value: 'unit', label: 'Unidad / pieza', short: 'unidad', plural: 'unidades' },
  { value: 'box', label: 'Caja', short: 'caja', plural: 'cajas' },
  { value: 'pack', label: 'Paquete', short: 'paquete', plural: 'paquetes' },
  { value: 'bag', label: 'Bolsa', short: 'bolsa', plural: 'bolsas' },
  { value: 'sack', label: 'Saco', short: 'saco', plural: 'sacos' },
  // Parle: estuche/paquete de refrescos o cervezas (término cubano).
  { value: 'parle', label: 'Parle', short: 'parle', plural: 'parles' },
  // Jaba: cajón/envase de varias piezas (cerveza, huevos…).
  { value: 'crate', label: 'Jaba', short: 'jaba', plural: 'jabas' },
  // Guacal: cajón de madera o plástico para fruta, vegetales o botellas (término cubano).
  { value: 'guacal', label: 'Guacal', short: 'guacal', plural: 'guacales' },
  { value: 'container', label: 'Contenedor', short: 'contenedor', plural: 'contenedores' },
  // Medidas (a granel): se cuentan y venden por peso o volumen, admiten decimales (2.5 kg)
  // y NO agrupan piezas, así que no usan units_per_box.
  { value: 'kg', label: 'Kilogramo (kg)', short: 'kg', plural: 'kg', measure: true },
  { value: 'lb', label: 'Libra (lb)', short: 'lb', plural: 'lb', measure: true },
  { value: 'liter', label: 'Litro (L)', short: 'litro', plural: 'litros', measure: true },
]

/**
 * Unidades de venta de productos ELABORADOS (café, comida): no entran al selector
 * de Almacén (`STOCK_UNITS`) pero se resuelven con las mismas funciones de etiqueta.
 * Ninguna es «empaquetada» (no usan units_per_box).
 */
export const PREPARED_STOCK_UNITS = [
  { value: 'portion', label: 'Porción', short: 'porción', plural: 'porciones' },
  { value: 'cup', label: 'Taza', short: 'taza', plural: 'tazas' },
  { value: 'plate', label: 'Plato', short: 'plato', plural: 'platos' },
  { value: 'glass', label: 'Vaso', short: 'vaso', plural: 'vasos' },
  { value: 'unit', label: 'Unidad', short: 'unidad', plural: 'unidades' },
]

const UNIT_BY_VALUE = new Map(STOCK_UNITS.map((u) => [u.value, u]))
PREPARED_STOCK_UNITS.forEach((u) => {
  if (!UNIT_BY_VALUE.has(u.value)) UNIT_BY_VALUE.set(u.value, u)
})
const PACKAGED_VALUES = new Set(
  STOCK_UNITS.filter((u) => u.value !== 'unit' && !u.measure).map((u) => u.value),
)
const MEASURE_VALUES = new Set(STOCK_UNITS.filter((u) => u.measure).map((u) => u.value))

/** Fila de la unidad; valores desconocidos/vacíos caen en `unit`. */
function stockUnitDef(value) {
  return UNIT_BY_VALUE.get(value) ?? UNIT_BY_VALUE.get('unit')
}

export function normalizeStockUnit(value) {
  return stockUnitDef(value).value
}

/** true = unidad empaquetada (agrupa piezas); false = unidad independiente (`unit`). */
export function isPackagedUnit(value) {
  return PACKAGED_VALUES.has(normalizeStockUnit(value))
}

/** true = medida a granel (kg, lb, litro): admite cantidades decimales y no agrupa piezas. */
export function isMeasureUnit(value) {
  return MEASURE_VALUES.has(normalizeStockUnit(value))
}

export function stockUnitShort(value) {
  return stockUnitDef(value).short
}

export function stockUnitPlural(value) {
  return stockUnitDef(value).plural
}

export function stockUnitLabel(value) {
  const u = stockUnitDef(value)
  return u.value === 'unit' ? 'unidad / pieza' : u.short
}

/** Etiqueta del campo `units_per_box` según la unidad elegida («Unidades por saco»). */
export function unitsPerLabel(value) {
  return `Unidades por ${stockUnitShort(value)}`
}

/** Precio/costo por unidad suelta cuando el producto se cuenta por una unidad empaquetada. */
export function perPieceFromBox(amount, unitsPerBox) {
  const a = Number(amount)
  const n = Number(unitsPerBox)
  if (!Number.isFinite(a) || !Number.isFinite(n) || n <= 0) return null
  return Math.round((a / n) * 100) / 100
}

export function normalizeUnitsPerBox(stockUnit, raw) {
  if (!isPackagedUnit(stockUnit)) return null
  if (raw === '' || raw == null) return null
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return null
  return n
}

/**
 * ¿El error es el CHECK antiguo de la BD (solo unit/box)? Ocurre al guardar una
 * unidad nueva mientras la migración 20261212 no está aplicada.
 */
export function isStockUnitCheckError(error) {
  const msg = String(error?.message || '')
  return error?.code === '23514' && /stock_unit_check/.test(msg)
}
