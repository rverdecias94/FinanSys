import { describe, it, expect } from 'vitest'
import {
  docTypeLabel,
  docStatusLabel,
  supplierDocLabel,
  canDownloadReceptionReport,
  classifyDifference,
  buildReceptionReport,
  RECEIVE_HELP,
  QUICK_HELP,
  ACTION_GUIDE,
} from './warehouseDocs'

const baseDoc = {
  id: 7,
  doc_type: 'receipt',
  doc_number: 'REC-000007',
  status: 'posted',
  partner_name: 'Distribuidora Sol',
  source_ref: 'F-1234',
  notes: 'Llegó en camión',
  posted_at: '2026-12-12T15:00:00Z',
  created_at: '2026-12-12T14:00:00Z',
  lines: [
    { id: 1, product_id: 1, qty: 10, unit_cost: 5, products: { name: 'Refresco', sku: 'REF-1', stock_unit: 'box', currency: 'CUP' } },
    { id: 2, product_id: 2, qty: 3, unit_cost: 2.5, lot_text: 'L9', notes: 'expires_on=2027-01-31', products: { name: 'Aceite', sku: null, stock_unit: 'unit', currency: 'CUP' } },
  ],
}

describe('etiquetas de comprobantes', () => {
  it('traduce tipos y estados al español', () => {
    expect(docTypeLabel('receipt')).toBe('Recepción')
    expect(docTypeLabel('quick_in')).toBe('Entrada rápida')
    expect(docTypeLabel('zzz')).toBe('zzz')
    expect(docStatusLabel('posted')).toBe('Registrado')
    expect(docStatusLabel('pending_approval')).toBe('Pendiente de aprobación')
    expect(docStatusLabel('reversed')).toBe('Reversado')
    expect(docStatusLabel('zzz')).toBe('zzz')
  })

  it('etiqueta el documento del proveedor', () => {
    expect(supplierDocLabel('invoice')).toBe('Factura')
    expect(supplierDocLabel('delivery_note')).toBe('Remisión / conduce')
    expect(supplierDocLabel(null)).toBe('Documento')
  })

  it('las ayudas diferencian Recibir de Movimiento rápido', () => {
    expect(RECEIVE_HELP).toMatch(/proveedor/i)
    expect(RECEIVE_HELP).toMatch(/Informe de Recepción/)
    expect(QUICK_HELP).toMatch(/sin papeleo/i)
    expect(QUICK_HELP).not.toMatch(/Informe de Recepción/)
  })
})

describe('ACTION_GUIDE', () => {
  it('explica cuándo usar cada acción y qué documento deja', () => {
    expect(ACTION_GUIDE.map((a) => a.key)).toEqual(['receipt', 'quick', 'issue', 'adjustment', 'count'])
    ACTION_GUIDE.forEach((a) => {
      expect(a.title).toBeTruthy()
      expect(a.when).toBeTruthy()
      expect(a.produces).toBeTruthy()
    })
    const quick = ACTION_GUIDE.find((a) => a.key === 'quick')
    const receipt = ACTION_GUIDE.find((a) => a.key === 'receipt')
    expect(receipt.produces).toMatch(/Informe de Recepción/)
    expect(quick.produces).toMatch(/sin Informe/)
  })
})

describe('canDownloadReceptionReport', () => {
  it('solo recepciones registradas', () => {
    expect(canDownloadReceptionReport(baseDoc)).toBe(true)
    expect(canDownloadReceptionReport({ ...baseDoc, status: 'draft' })).toBe(false)
    expect(canDownloadReceptionReport({ ...baseDoc, doc_type: 'quick_in' })).toBe(false)
    expect(canDownloadReceptionReport(null)).toBe(false)
  })
})

describe('classifyDifference', () => {
  it('detecta faltante, sobrante y conforme', () => {
    expect(classifyDifference(10, 8)).toEqual({ diff: -2, kind: 'shortage' })
    expect(classifyDifference(10, 12)).toEqual({ diff: 2, kind: 'overage' })
    expect(classifyDifference(10, 10)).toEqual({ diff: 0, kind: 'ok' })
  })
  it('sin cantidad del documento no hay diferencia', () => {
    expect(classifyDifference(null, 10)).toEqual({ diff: null, kind: null })
    expect(classifyDifference(undefined, 10)).toEqual({ diff: null, kind: null })
    expect(classifyDifference('', 10)).toEqual({ diff: null, kind: null })
  })
  it('evita errores de coma flotante', () => {
    expect(classifyDifference(0.3, 0.1 + 0.2)).toEqual({ diff: 0, kind: 'ok' })
  })
})

describe('buildReceptionReport', () => {
  it('arma encabezado, filas e importes sin cantidades del documento', () => {
    const r = buildReceptionReport(baseDoc)
    expect(r.folio).toBe('REC-000007')
    expect(r.supplier).toBe('Distribuidora Sol')
    expect(r.supplierDoc).toEqual({ label: 'Documento', ref: 'F-1234' })
    expect(r.hasDocumented).toBe(false)
    expect(r.hasDifferences).toBe(false)
    expect(r.hasCost).toBe(true)
    expect(r.currency).toBe('CUP')
    expect(r.rows).toHaveLength(2)
    expect(r.rows[0]).toMatchObject({
      n: 1, code: 'REF-1', name: 'Refresco', unit: 'caja', received: 10,
      documented: null, diff: null, kind: null, unitCost: 5, amount: 50,
    })
    expect(r.rows[1].code).toBe('—')
    expect(r.rows[1].remarks).toBe('Lote: L9 · Vence: 31/01/2027')
    expect(r.totals).toEqual({ received: 13, amount: 57.5, shortages: 0, overages: 0 })
  })

  it('con cantidades del documento calcula faltantes y sobrantes', () => {
    const doc = {
      ...baseDoc,
      supplier_doc_type: 'invoice',
      carrier_name: 'Juan Pérez',
      delivered_by_name: 'Chofer 1',
      received_by_name: 'Ana',
      lines: [
        { ...baseDoc.lines[0], qty_documented: 12 },
        { ...baseDoc.lines[1], qty_documented: 3 },
      ],
    }
    const r = buildReceptionReport(doc)
    expect(r.supplierDoc).toEqual({ label: 'Factura', ref: 'F-1234' })
    expect(r.carrier).toBe('Juan Pérez')
    expect(r.deliveredBy).toBe('Chofer 1')
    expect(r.receivedBy).toBe('Ana')
    expect(r.hasDocumented).toBe(true)
    expect(r.hasDifferences).toBe(true)
    expect(r.rows[0]).toMatchObject({ documented: 12, received: 10, diff: -2, kind: 'shortage' })
    expect(r.rows[1]).toMatchObject({ documented: 3, diff: 0, kind: 'ok' })
    expect(r.totals.shortages).toBe(1)
    expect(r.totals.overages).toBe(0)
  })

  it('sin costos no calcula importes y mezcla de monedas deja la moneda vacía', () => {
    const doc = {
      ...baseDoc,
      lines: [
        { id: 1, qty: 2, unit_cost: null, products: { name: 'A', stock_unit: 'unit', currency: 'CUP' } },
        { id: 2, qty: 1, unit_cost: null, products: { name: 'B', stock_unit: 'unit', currency: 'USD' } },
      ],
    }
    const r = buildReceptionReport(doc)
    expect(r.hasCost).toBe(false)
    expect(r.currency).toBe('')
    expect(r.rows[0].amount).toBeNull()
    expect(r.totals.amount).toBe(0)
  })

  it('tolera documentos incompletos', () => {
    const r = buildReceptionReport({ doc_number: 'REC-1', lines: undefined })
    expect(r.rows).toEqual([])
    expect(r.supplier).toBe('')
    expect(r.supplierDoc).toEqual({ label: 'Documento', ref: '' })
  })
})

describe('buildReceptionReport: presentación', () => {
  it('muestra cómo llegó (6 sacos) y deja lo recibido en unidad base', () => {
    const r = buildReceptionReport({ lines: [
      { qty: 600, doc_qty: 6, doc_unit: 'sack', products: { name: 'Azúcar', stock_unit: 'lb' } },
      { qty: 2, products: { name: 'Sal', stock_unit: 'lb' } },
    ] })
    expect(r.rows[0]).toMatchObject({ received: 600, presentation: '6 sacos', unit: 'lb' })
    expect(r.rows[1].presentation).toBe('')
  })
})
