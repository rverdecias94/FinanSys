/** Tope de filas por respuesta de la API de Supabase: si hay más, recorta SIN avisar. */
export const API_ROW_LIMIT = 1000

/**
 * Lee TODAS las filas de una consulta, en tandas. Úsalo siempre que se vaya a sumar, contar o
 * exportar en el cliente (si basta el total, mejor una RPC que sume en el servidor).
 *
 * Avanza por `id` (no por desplazamiento): así una venta registrada a mitad de la lectura no
 * repite ni salta filas. `buildQuery` debe devolver una consulta NUEVA en cada llamada, incluir
 * `id` en el select y no fijar orden; las filas llegan por id ascendente: reordénalas si importa.
 */
export async function fetchAllRows(buildQuery) {
  const rows = []
  let lastId = null
  for (;;) {
    let q = buildQuery()
    if (lastId !== null) q = q.gt('id', lastId)
    const { data, error } = await q.order('id', { ascending: true }).limit(API_ROW_LIMIT)
    if (error) throw error
    const page = data || []
    rows.push(...page)
    if (page.length < API_ROW_LIMIT) return rows
    lastId = page[page.length - 1].id
  }
}
