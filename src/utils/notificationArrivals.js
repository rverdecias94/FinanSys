/**
 * Detecta notificaciones recién llegadas comparando con las ya vistas.
 * `seen` null = primera carga: se registran todas sin avisar (no hay "llegadas").
 * Solo avisa de las no leídas.
 */
export function pickArrivals(items, seen) {
  const nextSeen = new Set(seen || [])
  const arrivals = []
  for (const n of items || []) {
    if (seen && !nextSeen.has(n.id) && !n.read) arrivals.push(n)
    nextSeen.add(n.id)
  }
  // Más antiguas primero: así el toast más reciente queda arriba.
  arrivals.sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
  return { arrivals, seen: nextSeen }
}
