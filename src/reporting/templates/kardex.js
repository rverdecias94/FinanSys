import { format } from 'date-fns'
import {
  buildPeriodKardexByProduct,
  formatValuation,
} from '@/reporting/metrics/warehouseMetrics'
import {
  createReportDocument,
  REPORT_TYPES,
  DEFAULT_DISCLAIMER,
} from '@/reporting/documentModel'
import { formatReportQty, formatReportCost } from '@/reporting/reportFormat'

function fmtDate(v) {
  if (!v) return '—'
  try {
    return format(new Date(v), 'dd/MM/yyyy HH:mm')
  } catch {
    return String(v)
  }
}

/**
 * Libro de movimientos / Kardex por producto.
 * Valoración solo con unit_cost; si falta → N/D. Saldo inicial explícito.
 */
export function buildKardexDocument({
  movements = [],
  dateFilter = null,
  company = null,
  generatedBy = null,
  productId = null,
  periodContext = null,
} = {}) {
  const periodLabel = periodContext?.label || dateFilter?.label || 'Sin período'
  const reportDate = format(new Date(), 'dd/MM/yyyy')
  const from = periodContext?.from ?? dateFilter?.startDate ?? null
  const to = periodContext?.effectiveTo ?? periodContext?.to ?? dateFilter?.endDate ?? null

  let books = buildPeriodKardexByProduct(movements, { from, to })
  if (productId != null) {
    books = books.filter((b) => b.productKey === String(productId))
  }

  const warnings = []
  const incomplete = books.filter((b) => !b.valuationAvailable)
  if (incomplete.length) {
    warnings.push(
      `${incomplete.length} producto(s) sin valoración completa: falta el costo de entrada en una o más líneas. No se usa el costo promedio actual del producto.`
    )
  }
  const negatives = books.filter((b) => b.negativeBalance)
  if (negatives.length) {
    warnings.push(
      `${negatives.length} producto(s) con saldo reconstruido negativo al cierre.`
    )
  }
  if (!books.length) {
    warnings.push('No hay movimientos para armar Kardex en el alcance seleccionado.')
  }
  warnings.push(
    'El catálogo de productos no registra la unidad de medida (se muestra «—»). Los saldos son reconstruidos, no una existencia física verificada.'
  )
  if (periodContext?.warnings?.length) warnings.push(...periodContext.warnings)

  const sections = [
    {
      title: '1. Metodología',
      content:
        `${DEFAULT_DISCLAIMER} El Kardex acumula cantidades por producto según la fecha del movimiento. ` +
        'El valor de línea y el saldo valorado solo existen cuando el costo unitario quedó sellado en el movimiento. ' +
        'No se utiliza el costo promedio actual del producto. Las referencias de documento o comprobante se muestran solo si el movimiento las tiene; no se inventan.',
    },
    {
      title: '2. Alcance',
      content: `Libro de movimientos de almacén — ${periodLabel}. ${books.length} producto(s). Las cantidades de productos distintos no son sumables entre sí.`,
    },
  ]

  books.forEach((book, idx) => {
    const headers = [
      'Fecha',
      'ID mov.',
      'Documento / Ref.',
      'Entrada',
      'Salida',
      'Saldo (cantidad)',
      'Costo unit.',
      'Valor línea',
      'Saldo valor',
    ]
    const rows = (book.periodRows || []).map((r) => [
      fmtDate(r.effectiveAt),
      r.movementId != null ? String(r.movementId) : '—',
      r.sourceRef || '—',
      r.qtyIn != null ? formatReportQty(r.qtyIn) : '—',
      r.qtyOut != null ? formatReportQty(r.qtyOut) : '—',
      formatReportQty(r.balanceQty),
      r.unitCost != null ? formatReportCost(r.unitCost) : 'N/D',
      r.lineValue != null ? formatValuation(r.lineValue, true) : 'N/D',
      r.balanceValue != null ? formatValuation(r.balanceValue, true) : 'N/D',
    ])

    const openingNote =
      `Saldo inicial (cantidad): ${formatReportQty(book.openingQty)}` +
      (book.openingValuationAvailable
        ? ` · Valor inicial: ${formatValuation(book.openingValue, true)}${book.currency ? ` ${book.currency}` : ''}`
        : ' · Valor inicial: N/D') +
      `. Origen: ${book.openingSource}`

    let closeNote
    if (book.negativeBalance) {
      closeNote = `Saldo final (cantidad): ${formatReportQty(book.finalQty)} · Valor final: N/D (saldo negativo, no se valora)`
    } else if (book.valuationAvailable) {
      closeNote = `Saldo final: ${formatReportQty(book.finalQty)} · Valor final: ${formatValuation(book.finalValue, true)}${book.currency ? ` ${book.currency}` : ''}`
    } else {
      closeNote = `Saldo final (cantidad): ${formatReportQty(book.finalQty)} · Valor final: N/D (${book.missingCostLines} línea(s) sin costo de entrada)`
    }

    const flags = []
    if (book.negativeBalance) flags.push('Saldo reconstruido negativo al cierre.')
    if (!book.valuationAvailable) flags.push('Valoración incompleta (falta el costo de entrada).')
    if ((book.periodRows || []).some((r) => r.missingCost)) {
      flags.push('Hay movimientos del período sin costo de entrada sellado.')
    }

    sections.push({
      title: `3.${idx + 1} Kardex — ${book.productName}`,
      content:
        `SKU: ${book.sku || '—'} · Unidad de medida: — · Moneda: ${book.currency || '—'}. ${openingNote}` +
        (flags.length ? ` Alertas: ${flags.join(' ')}` : ''),
      type: 'table',
      headers,
      rows: rows.length ? rows : [['—', '—', '—', '—', '—', formatReportQty(book.openingQty), 'N/D', 'N/D', 'N/D']],
      notes: closeNote,
      pageBreakBefore: idx > 0,
    })
  })

  return createReportDocument({
    type: REPORT_TYPES.KARDEX,
    title: 'Libro de movimientos (Kardex)',
    disclaimer: DEFAULT_DISCLAIMER,
    company,
    period: {
      from,
      to: periodContext?.to ?? to,
      label: periodLabel,
      cutoffAt: periodContext?.cutoffAt ?? to,
      timezone: periodContext?.timezone ?? null,
    },
    generatedBy,
    criteria: {
      cashBasis: 'recorded',
      valuation: books.some((b) => b.valuationAvailable) ? 'wac_sealed_unit_cost' : 'none',
      currencyMode: 'native',
      dateField: 'moved_at_or_created_at',
      stockBasis: 'reconstructed_movements',
    },
    filters: { modules: ['almacen'], productId },
    kpis: [
      {
        code: 'products_kardex',
        label: 'Productos en Kardex',
        value: books.length,
        unit: 'count',
        currency: null,
        sourceRefs: [],
      },
      {
        code: 'lines',
        label: 'Líneas de movimiento (alcance)',
        value: (movements || []).length,
        unit: 'count',
        currency: null,
        sourceRefs: [],
      },
      {
        code: 'negative',
        label: 'Productos con saldo negativo',
        value: negatives.length,
        unit: 'count',
        currency: null,
        sourceRefs: [],
      },
    ],
    sections,
    warnings,
    methodology: [
      'Fecha = fecha del movimiento; si no tiene, la fecha en que se registró.',
      'Saldo inicial = saldo de los movimientos anteriores al inicio del período.',
      'Valor de cada línea = cantidad × costo de entrada sellado; «N/D» si falta ese costo.',
      'No se utiliza el costo promedio actual del producto.',
      'Las columnas de documento y referencia solo se llenan si el movimiento las tiene.',
    ],
    metadata: [
      { label: 'Período', value: periodLabel },
      { label: 'Fecha de emisión', value: reportDate },
      { label: 'Fuente', value: 'Movimientos de almacén (costo de entrada histórico)' },
      {
        label: 'Moneda(s)',
        value: [...new Set(books.map((b) => b.currency).filter(Boolean))].join(' / ') || '—',
      },
    ],
  })
}
