import { stockUnitPlural, stockUnitShort } from '@/utils/stockUnit'

/**
 * Textos y datos puros de los comprobantes de Almacén (sin React ni red).
 * Aquí viven las etiquetas en español, las ayudas «cuándo usar cuál» y el
 * armado de los datos del Informe de Recepción (IR, modelo SNC-2-04).
 */

export const DOC_TYPE_LABELS = {
  receipt: 'Recepción',
  issue: 'Salida',
  adjustment: 'Ajuste',
  transfer: 'Transferencia',
  count: 'Conteo',
  return: 'Devolución',
  quick_in: 'Entrada rápida',
  quick_out: 'Salida rápida',
}

export const DOC_STATUS_LABELS = {
  draft: 'Borrador',
  pending_approval: 'Pendiente de aprobación',
  posted: 'Registrado',
  cancelled: 'Cancelado',
  reversed: 'Reversado',
}

/** Documento con que el proveedor ampara la entrega. */
export const SUPPLIER_DOC_TYPES = [
  { value: 'invoice', label: 'Factura' },
  { value: 'delivery_note', label: 'Remisión / conduce' },
  { value: 'contract', label: 'Contrato' },
  { value: 'other', label: 'Otro documento' },
]

/** Ayudas que diferencian «Recibir» de «Movimiento rápido» (se muestran en la UI). */
export const RECEIVE_HELP =
  'Llegó mercancía de un proveedor. Queda constancia con comprobante e Informe de Recepción.'
export const QUICK_HELP =
  'Suma o resta stock en segundos, sin papeleo: mermas, uso interno o una corrección.'

/**
 * «¿Cuál uso?»: cuándo corresponde cada acción de la barra de Almacén.
 * `produces` dice qué documento deja, para que la diferencia sea concreta.
 */
export const ACTION_GUIDE = [
  {
    key: 'receipt',
    title: 'Recibir mercancía',
    when: 'Llegó una compra o entrega de un proveedor (con factura o remisión).',
    produces: 'Comprobante REC- e Informe de Recepción en PDF.',
  },
  {
    key: 'quick',
    title: 'Movimiento rápido',
    when: 'Sumar o restar stock sin papeleo: merma, uso interno, una corrección pequeña.',
    produces: 'Comprobante QIN-/QOUT-, sin Informe. Funciona sin conexión.',
  },
  {
    key: 'issue',
    title: 'Salida',
    when: 'Sacar mercancía por consumo o entrega y dejarlo registrado.',
    produces: 'Comprobante SAL-.',
  },
  {
    key: 'adjustment',
    title: 'Ajustar',
    when: 'El stock no coincide con la realidad y conoces el motivo (rotura, pérdida).',
    produces: 'Comprobante AJU- con motivo.',
  },
  {
    key: 'count',
    title: 'Contar',
    when: 'Cuentas lo que hay en el estante y el sistema ajusta la diferencia.',
    produces: 'Comprobante CNT-/AJU-; diferencias grandes esperan aprobación.',
  },
]

export function docTypeLabel(type) {
  return DOC_TYPE_LABELS[type] || type || ''
}

export function docStatusLabel(status) {
  return DOC_STATUS_LABELS[status] || status || ''
}

export function supplierDocLabel(type) {
  return SUPPLIER_DOC_TYPES.find((t) => t.value === type)?.label || 'Documento'
}

/** El IR solo existe para recepciones formales ya registradas. */
export function canDownloadReceptionReport(doc) {
  return doc?.doc_type === 'receipt' && doc?.status === 'posted'
}

const EPS = 1e-9

/**
 * Compara lo que dice el documento del proveedor con lo físicamente recibido.
 * `kind`: 'shortage' (faltante) | 'overage' (sobrante) | 'ok' | null (sin dato).
 */
export function classifyDifference(documented, received) {
  if (documented === null || documented === undefined || documented === '') {
    return { diff: null, kind: null }
  }
  const d = Number(documented)
  const r = Number(received)
  if (!Number.isFinite(d) || !Number.isFinite(r)) return { diff: null, kind: null }
  const raw = Math.round((r - d) * 1e6) / 1e6
  if (Math.abs(raw) < EPS) return { diff: 0, kind: 'ok' }
  return { diff: raw, kind: raw < 0 ? 'shortage' : 'overage' }
}

function formatIsoDateEs(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''))
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || '')
}

function lineRemarks(line) {
  const parts = []
  if (line.lot_text) parts.push(`Lote: ${line.lot_text}`)
  if (line.serial_text) parts.push(`Serie: ${line.serial_text}`)
  const exp = /^expires_on=(.+)$/.exec(String(line.notes || ''))
  if (exp) parts.push(`Vence: ${formatIsoDateEs(exp[1])}`)
  else if (line.notes) parts.push(String(line.notes))
  return parts.join(' · ')
}

function numOrNull(v) {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/**
 * Datos listos para imprimir del Informe de Recepción a partir de un
 * comprobante de almacén con sus líneas (`getWarehouseDocument`).
 */
export function buildReceptionReport(doc) {
  const lines = Array.isArray(doc?.lines) ? doc.lines : []
  let shortages = 0
  let overages = 0
  let totalReceived = 0
  let totalAmount = 0

  const rows = lines.map((line, i) => {
    const received = Number(line.qty) || 0
    const documented = numOrNull(line.qty_documented)
    const { diff, kind } = classifyDifference(documented, received)
    const unitCost = numOrNull(line.unit_cost)
    const amount = unitCost === null ? null : Math.round(unitCost * received * 100) / 100
    if (kind === 'shortage') shortages += 1
    if (kind === 'overage') overages += 1
    totalReceived += received
    if (amount !== null) totalAmount += amount
    return {
      n: i + 1,
      code: line.products?.sku || '—',
      name: line.products?.name || `Producto #${line.product_id ?? ''}`.trim(),
      unit: stockUnitShort(line.products?.stock_unit),
      // Cómo llegó (p. ej. «6 sacos»), si se registró; lo recibido sigue en unidad base.
      presentation: Number(line.doc_qty) > 0 && line.doc_unit
        ? `${Number(line.doc_qty)} ${Number(line.doc_qty) === 1 ? stockUnitShort(line.doc_unit) : stockUnitPlural(line.doc_unit)}`
        : '',
      documented,
      received,
      diff,
      kind,
      unitCost,
      amount,
      remarks: lineRemarks(line),
    }
  })

  const currencies = new Set(
    lines.map((l) => l.products?.currency).filter(Boolean),
  )

  return {
    folio: doc?.doc_number || '',
    date: doc?.posted_at || doc?.created_at || null,
    supplier: doc?.partner_name || '',
    supplierDoc: { label: supplierDocLabel(doc?.supplier_doc_type), ref: doc?.source_ref || '' },
    carrier: doc?.carrier_name || '',
    deliveredBy: doc?.delivered_by_name || '',
    receivedBy: doc?.received_by_name || '',
    notes: doc?.notes || '',
    rows,
    hasDocumented: rows.some((r) => r.documented !== null),
    hasDifferences: shortages + overages > 0,
    hasCost: rows.some((r) => r.unitCost !== null),
    currency: currencies.size === 1 ? [...currencies][0] : '',
    totals: {
      received: Math.round(totalReceived * 1e6) / 1e6,
      amount: Math.round(totalAmount * 100) / 100,
      shortages,
      overages,
    },
  }
}
