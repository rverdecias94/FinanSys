// Límites de fecha para filtrar `transactions.date` (timestamptz).
// Las ventas del Mostrador/Tienda guardan «solo fecha» a 00:00Z y los formularios
// guardan medianoche local (04/05Z). Con límites en medianoche LOCAL, el día 1 caía
// en el mes anterior en UTC-5. Tomamos el día de calendario local y lo expresamos
// a 00:00Z: ambas formas de guardar caen en el mismo día (ECO-01).

export function calendarStartIso(d) {
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString()
}

export function calendarEndIso(d) {
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999)).toISOString()
}

/** Mes (0-11) al que pertenece una fecha guardada, con el mismo criterio. */
export function calendarMonthIndex(value) {
  return new Date(value).getUTCMonth()
}
