import { describe, it, expect, vi, beforeEach } from 'vitest'

const saveMock = vi.fn()

vi.mock('jspdf', () => {
  class FakeJsPDF {
    constructor() {
      this.internal = { pageSize: { getWidth: () => 210 } }
    }
    setFontSize() {}
    setFont() {}
    text() {}
    setTextColor() {}
    setDrawColor() {}
    line() {}
    splitTextToSize(t) { return [String(t)] }
    save(...args) { saveMock(...args) }
  }
  return { default: FakeJsPDF }
})

vi.mock('./reportBranding', () => ({
  buildCompanyLines: () => ({ name: 'Demo SA', lines: ['NIT 123'] }),
}))

import { downloadReceiptPdf } from '@/utils/receiptPdf'

describe('downloadReceiptPdf', () => {
  beforeEach(() => {
    saveMock.mockClear()
  })

  it('genera PDF con tax 0 sin fallar', async () => {
    await downloadReceiptPdf({
      transaction: {
        id: 1,
        type: 'income',
        date: '2026-11-16',
        category: 'Ventas',
        description: 'Prueba',
        amount: 100,
        currency: 'CUP',
        tax_rate: 0,
        tax_amount: 0,
        document_folio: 'R-000001',
      },
      company: { tradeName: 'Demo' },
    })
    expect(saveMock).toHaveBeenCalled()
  })

  it('genera PDF con desglose de impuesto', async () => {
    await downloadReceiptPdf({
      transaction: {
        id: 2,
        type: 'income',
        date: '2026-11-16',
        category: 'Ventas',
        description: 'Con IVA',
        amount: 1160,
        currency: 'MXN',
        tax_rate: 16,
        tax_amount: 160,
      },
      taxLabel: 'IVA',
      folio: 'R-000002',
    })
    expect(saveMock).toHaveBeenCalledWith('comprobante_R-000002.pdf')
  })
})
