import { describe, it, expect, vi, beforeEach } from 'vitest'

const saveMock = vi.fn()
const textCalls = []
const autoTableMock = vi.fn()

vi.mock('jspdf', () => {
  class FakeJsPDF {
    constructor() {
      this.internal = { pageSize: { getWidth: () => 210, getHeight: () => 297 } }
    }
    setFontSize() {}
    setFont() {}
    text(t) { textCalls.push(Array.isArray(t) ? t.join(' ') : String(t)) }
    setTextColor() {}
    setDrawColor() {}
    line() {}
    addPage() {}
    addImage() {}
    splitTextToSize(t) { return [String(t)] }
    save(...args) { saveMock(...args) }
  }
  return { default: FakeJsPDF }
})

vi.mock('jspdf-autotable', () => ({ default: (...args) => autoTableMock(...args) }))

vi.mock('./reportBranding', () => ({
  buildCompanyLines: () => ({ name: 'Demo SA', lines: ['NIT 123'] }),
  loadLogoAsPng: async () => null,
}))

import { downloadReceptionReportPdf, receptionReportColumns } from '@/utils/receptionReportPdf'
import { buildReceptionReport } from '@/utils/warehouseDocs'

const doc = {
  doc_type: 'receipt',
  status: 'posted',
  doc_number: 'REC-000007',
  partner_name: 'Distribuidora Sol',
  source_ref: 'F-1234',
  created_at: '2026-12-12T14:00:00Z',
  lines: [
    { id: 1, product_id: 1, qty: 10, unit_cost: 5, products: { name: 'Refresco', sku: 'REF-1', stock_unit: 'box', currency: 'CUP' } },
  ],
}

describe('receptionReportColumns', () => {
  it('sin datos del documento ni costos solo muestra lo recibido', () => {
    const r = buildReceptionReport({ ...doc, lines: [{ id: 1, qty: 2, products: { name: 'A' } }] })
    expect(receptionReportColumns(r).map((c) => c.head)).toEqual(['#', 'Código', 'Descripción', 'U/M', 'Recibido'])
  })

  it('con cantidades del documento añade «Según doc.» y «Diferencia»; con costo añade importes', () => {
    const r = buildReceptionReport({ ...doc, lines: [{ ...doc.lines[0], qty_documented: 12 }] })
    expect(receptionReportColumns(r).map((c) => c.head)).toEqual([
      '#', 'Código', 'Descripción', 'U/M', 'Según doc.', 'Recibido', 'Diferencia', 'Costo', 'Importe',
    ])
  })
})

describe('downloadReceptionReportPdf', () => {
  beforeEach(() => {
    saveMock.mockClear()
    autoTableMock.mockClear()
    textCalls.length = 0
  })

  it('genera el PDF con folio y sin impuestos', async () => {
    const name = await downloadReceptionReportPdf({ document: doc, company: { tradeName: 'Demo' } })
    expect(name).toBe('IR_REC-000007.pdf')
    expect(saveMock).toHaveBeenCalledWith('IR_REC-000007.pdf')
    const all = textCalls.join(' | ')
    expect(all).toContain('INFORME DE RECEPCIÓN')
    expect(all).toContain('No. REC-000007')
    expect(all).toContain('Distribuidora Sol')
    expect(all).toContain('Recibe (jefe de almacén)')
    expect(all).not.toMatch(/impuesto/i)
    expect(autoTableMock).toHaveBeenCalledTimes(1)
    const body = autoTableMock.mock.calls[0][1].body
    expect(body[0]).toContain('Refresco')
  })

  it('avisa del reclamo cuando hay diferencias', async () => {
    await downloadReceptionReportPdf({
      document: { ...doc, lines: [{ ...doc.lines[0], qty_documented: 12 }] },
    })
    expect(textCalls.join(' | ')).toMatch(/1 faltante\(s\)/)
  })

  it('rechaza documentos que no son recepciones registradas', async () => {
    await expect(downloadReceptionReportPdf({ document: { ...doc, doc_type: 'quick_in' } })).rejects.toThrow()
    await expect(downloadReceptionReportPdf({ document: { ...doc, status: 'draft' } })).rejects.toThrow()
  })
})
