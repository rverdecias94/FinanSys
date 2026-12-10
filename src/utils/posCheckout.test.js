import { describe, expect, it } from 'vitest'
import { buildCounterSaleArgs, changeFor, parseAmount } from './posTicket'
import { buildReceipt, receiptText, whatsappShareUrl } from './posReceipt'

describe('cobro del mostrador', () => {
  it('parsea importes tecleados', () => {
    expect(parseAmount('1 200,50')).toBe(1200.5)
    expect(parseAmount('20.5')).toBe(20.5)
    expect(parseAmount('1,200.75')).toBe(1200.75)
    expect(parseAmount('')).toBeNull()
    expect(parseAmount('abc')).toBeNull()
    expect(parseAmount('-3')).toBeNull()
  })

  it('calcula el cambio y la falta', () => {
    expect(changeFor(8.25, '10')).toEqual({ received: 10, change: 1.75, short: 0, valid: true })
    expect(changeFor(1200, '')).toEqual({ received: 1200, change: 0, short: 0, valid: true }) // exacto
    expect(changeFor(1200, '1000')).toMatchObject({ short: 200, change: 0, valid: false })
    expect(changeFor(0.1 + 0.2, '0.3').valid).toBe(true) // sin ruido de coma flotante
    expect(changeFor(5, 'x').valid).toBe(false)
  })

  it('arma los argumentos de la RPC', () => {
    const lines = [{ productId: 9, quantity: 2, unit_price: 600 }]
    const args = buildCounterSaleArgs({
      lines, customer: { id: 3, name: 'Ana' }, note: ' bolsa ', method: 'cash',
      received: { CUP: 2000 }, accountOverride: { USD: '7', CUP: '' },
      localDate: '2026-12-10', clientUuid: 'u-1',
    })
    expect(args.items).toEqual([{ product_id: 9, quantity: 2, unit_price: 600 }])
    expect(args.overrides).toEqual({ USD: '7' })
    expect(args.payload).toEqual({
      payment_method: 'cash', local_date: '2026-12-10', contact_id: 3, note: 'bolsa', received: { CUP: 2000 },
    })
    const other = buildCounterSaleArgs({
      lines, method: 'other', label: ' Transfermóvil ', received: { CUP: 5 }, localDate: 'd', clientUuid: 'u',
    })
    expect(other.payload).toEqual({ payment_method: 'other', local_date: 'd', payment_label: 'Transfermóvil' })
  })

  it('genera el texto del comprobante y el enlace de WhatsApp', () => {
    const r = buildReceipt({
      folio: 'R-000002',
      lines: [{ name: 'Agua', quantity: 2, unit_price: 4500, currency: 'CUP', amount: 9000 }],
      totals: [{ currency: 'CUP', amount: 9000 }],
      paid: { CUP: { received: 10000, change: 1000 } },
      method: 'cash', customer: { name: 'Ana' }, businessName: 'Tienda Sol', date: new Date(2026, 11, 10, 9, 5),
    })
    const text = receiptText(r)
    expect(text).toContain('*Tienda Sol*')
    expect(text).toContain('Ticket R-000002 · 10/12/2026 09:05')
    expect(text).toContain('2 × Agua')
    expect(text).toContain('Cambio')
    expect(text).toContain('Cliente: Ana')
    expect(whatsappShareUrl(text, '+53 5555 1234')).toMatch(/^https:\/\/wa\.me\/5355551234\?text=/)
    expect(whatsappShareUrl(text, '')).toMatch(/^https:\/\/wa\.me\/\?text=/)
  })
})
