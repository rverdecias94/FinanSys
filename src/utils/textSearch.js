/**
 * Utilidades de búsqueda de texto tolerante: insensible a mayúsculas/minúsculas
 * y a acentos/diacríticos (á=a, ñ=n, ü=u). Se usa, por ejemplo, para que el
 * combobox de categorías encuentre «Nómina» escribiendo «nomina».
 */

/** Normaliza una cadena para comparar: sin acentos, en minúsculas y recortada. */
export function normalizeSearch(value) {
  if (value == null) return ''
  return String(value)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
}

/**
 * ¿`text` contiene `query` ignorando mayúsculas y acentos?
 * Una búsqueda vacía coincide con todo.
 */
export function matchesSearch(text, query) {
  const q = normalizeSearch(query)
  if (!q) return true
  return normalizeSearch(text).includes(q)
}
