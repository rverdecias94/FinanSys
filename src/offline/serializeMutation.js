// Variables de mutación deben ser 100% serializables (JSON → IndexedDB) para
// poder reanudar tras recargar. Nada de File/Blob/Date en el payload final.

/**
 * Fecha del HECHO (`date`, `due_date`) → día de calendario LOCAL expresado a 00:00Z.
 * Toda la app lee el día de un movimiento por su parte UTC (`parseCalendarDate`,
 * filtros `calendarStartIso`/`calendarEndIso`, cierre de período `date::date`), y el
 * Mostrador/Tienda ya guardan así. Antes el formulario mandaba la hora actual: un
 * movimiento creado de noche (p. ej. 21:00 en UTC-4 = 01:00Z) salía al día siguiente
 * y, al editarlo, quedaba guardado en ese día siguiente.
 */
function toCalendarDayIso(value) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null
    const y = value.getFullYear()
    const m = String(value.getMonth() + 1).padStart(2, '0')
    const d = String(value.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}T00:00:00.000Z`
  }
  return value ?? null
}

/** Quita File/Blob de adjuntos; deja solo URLs string ya subidas. */
export function stripBinaryAttachments(payload = {}) {
  const attachments = Array.isArray(payload.attachments)
    ? payload.attachments.filter((a) => typeof a === 'string' && a.trim() !== '')
    : []
  const deleted = Array.isArray(payload.deleted_attachments)
    ? payload.deleted_attachments.filter((a) => typeof a === 'string' && a.trim() !== '')
    : []
  return {
    ...payload,
    attachments,
    deleted_attachments: deleted,
  }
}

/** Serializa un payload de transacción para el outbox (create/update). */
export function serializeTransactionPayload(payload = {}) {
  const clean = stripBinaryAttachments(payload)
  return {
    ...clean,
    date: toCalendarDayIso(clean.date),
    due_date: toCalendarDayIso(clean.due_date),
    amount: clean.amount != null ? Number(clean.amount) : clean.amount,
    contact_id: clean.contact_id != null && clean.contact_id !== ''
      ? Number(clean.contact_id)
      : null,
    account_id: clean.account_id != null && clean.account_id !== ''
      ? Number(clean.account_id)
      : null,
    tax_rate: clean.tax_rate != null ? Number(clean.tax_rate) || 0 : 0,
    tax_amount: clean.tax_amount != null ? Number(clean.tax_amount) || 0 : 0,
    product_id: clean.product_id != null ? Number(clean.product_id) : clean.product_id,
    qty: clean.qty != null ? Number(clean.qty) : clean.qty,
    unit_price: clean.unit_price != null ? Number(clean.unit_price) : clean.unit_price,
  }
}

/** ¿Hay algún File/Blob en adjuntos? (bloqueo offline de adjuntos). */
export function payloadHasBinaryAttachments(payload = {}) {
  const list = [
    ...(Array.isArray(payload.attachments) ? payload.attachments : []),
    ...(Array.isArray(payload.deleted_attachments) ? payload.deleted_attachments : []),
  ]
  return list.some(
    (a) => typeof File !== 'undefined' && a instanceof File
  ) || list.some(
    (a) => typeof Blob !== 'undefined' && a instanceof Blob && typeof a !== 'string'
  )
}
