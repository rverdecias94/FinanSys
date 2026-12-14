import { describe, it, expect } from 'vitest'
import { buildPosStats } from './posStats'

const NOW = new Date(2026, 11, 13, 18, 0, 0)
const at = (day, h) => new Date(2026, 11, day, h, 0, 0).toISOString()
const tx = (o) => ({
  type: 'income', status: 'paid', currency: 'CUP', details: { source: 'mostrador', payment_method: 'cash' },
  sale_items: [], ...o,
})

describe('buildPosStats', () => {
  const rows = [
    tx({ id: 1, document_folio: 'R-1', amount: 300, date: at(13, 10), sale_items: [
      { qty: 2, unit_price: 100, products: { name: 'Refresco' } },
      { qty: 1, unit_price: 100, products: { name: 'Galleta' } },
    ] }),
    tx({ id: 2, document_folio: 'R-2', amount: 100, date: at(13, 11), details: { source: 'mostrador', payment_method: 'other', payment_label: 'Transfermóvil' },
      sale_items: [{ qty: 1, unit_price: 100, products: { name: 'Refresco' } }] }),
    // Ticket cobrado en dos monedas (mismo folio): es UNA venta.
    tx({ id: 3, document_folio: 'R-3', amount: 50, date: at(12, 15), sale_items: [{ qty: 1, unit_price: 50, products: { name: 'Galleta' } }] }),
    tx({ id: 4, document_folio: 'R-3', amount: 2, currency: 'USD', date: at(12, 15) }),
    tx({ id: 5, document_folio: 'R-4', amount: 999, status: 'void', date: at(12, 9), sale_items: [{ qty: 9, unit_price: 111, products: { name: 'Anulado' } }] }),
    // Ajuste de cambio y ventas de otra fuente: fuera.
    tx({ id: 6, document_folio: 'R-5', amount: 1, date: at(12, 9), details: { source: 'mostrador_fx' } }),
    tx({ id: 7, document_folio: 'F-1', amount: 70, date: at(12, 9), details: { source: 'finanzas' } }),
  ]
  const s = buildPosStats(rows, { days: 7, now: NOW })

  it('cuenta tickets por folio, sin anuladas ni otras fuentes', () => {
    expect(s.tickets).toBe(3)
    expect(s.voidedTickets).toBe(1)
  })
  it('suma por moneda sin mezclar y calcula el ticket promedio', () => {
    expect(s.sales.find((x) => x.currency === 'CUP')).toMatchObject({ value: 450, average: 150 })
    expect(s.sales.find((x) => x.currency === 'USD')).toMatchObject({ value: 2, average: 2 })
  })
  it('medios de cobro por ticket', () => {
    expect(s.payments).toEqual(expect.arrayContaining([
      { label: 'Efectivo', value: 2 }, { label: 'Transfermóvil', value: 1 },
    ]))
  })
  it('más vendidos por unidades; ignora lo anulado', () => {
    expect(s.topProducts[0]).toMatchObject({ label: 'Refresco', value: 3 })
    expect(s.topProducts[0].revenue).toEqual([{ currency: 'CUP', value: 300 }])
    expect(s.topProducts.map((p) => p.label)).not.toContain('Anulado')
  })
  it('ventas por día y por hora (por ticket)', () => {
    expect(s.perDay.find((d) => d.key === '2026-12-13').value).toBe(2)
    expect(s.perDay.find((d) => d.key === '2026-12-12').value).toBe(1)
    expect(s.perHour[10].value).toBe(1)
    expect(s.perHour[15].value).toBe(1)
  })
  it('usa sold_at cuando existe (venta offline sincronizada tarde)', () => {
    const r = buildPosStats([tx({ id: 9, document_folio: 'R-9', amount: 5, date: at(13, 18), details: { source: 'mostrador', sold_at: at(10, 8) } })], { days: 7, now: NOW })
    expect(r.perDay.find((d) => d.key === '2026-12-10').value).toBe(1)
    expect(r.perHour[8].value).toBe(1)
  })
  it('vacío', () => {
    expect(buildPosStats([], { days: 7, now: NOW })).toMatchObject({ tickets: 0, sales: [], topProducts: [] })
  })
})
