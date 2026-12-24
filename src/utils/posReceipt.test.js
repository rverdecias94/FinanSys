import { describe, it, expect } from 'vitest'
import { buildReceipt, folioShortNumber, receiptFolio, receiptText } from './posReceipt'

describe('folioShortNumber', () => {
  it('convierte el folio en un número corto y memorable', () => {
    expect(folioShortNumber('R-000008')).toBe('#8')
    expect(folioShortNumber('REC-000123')).toBe('#123')
    expect(folioShortNumber('')).toBe('')
    expect(folioShortNumber(null)).toBe('')
  })
})

const base = {
  lines: [{ name: 'Refresco', quantity: 2, unit_price: 5, currency: 'USD', amount: 10 }],
  totals: [{ currency: 'USD', amount: 10 }],
  paid: { USD: { received: 20, change: 10 } },
  method: 'cash',
  businessName: 'Tienda',
  date: new Date(2026, 11, 12, 10, 30),
}

describe('comprobante del mostrador: venta pendiente de sincronizar', () => {
  it('con folio del servidor no es pendiente', () => {
    const r = buildReceipt({ ...base, folio: 'T-0007' })
    expect(r.pending).toBe(false)
    expect(receiptFolio(r)).toBe('T-0007')
    expect(receiptText(r)).not.toMatch(/Pendiente de sincronizar/)
  })

  it('sin conexión: sin folio, marcado PENDIENTE y con aviso honesto', () => {
    const r = buildReceipt({ ...base, folio: undefined, pending: true })
    expect(r.pending).toBe(true)
    expect(receiptFolio(r)).toBe('PENDIENTE')
    const text = receiptText(r)
    expect(text).toContain('Ticket PENDIENTE')
    expect(text).toMatch(/Pendiente de sincronizar/)
  })

  it('sin folio y sin pendiente conserva el guion', () => {
    expect(receiptFolio(buildReceipt({ ...base }))).toBe('—')
  })
})
