import { describe, it, expect } from 'vitest'
import { groupCounterSales, buildSaleReceipt, withinSalePeriod } from './posSalesHistory'

const row = (over = {}) => ({
  id: 1,
  currency: 'CUP',
  amount: 100,
  status: 'posted',
  date: '2026-12-20T10:00:00Z',
  document_folio: 'MOST-1',
  details: { source: 'mostrador' },
  sale_items: [{ qty: 2, unit_price: 50, products: { name: 'Café', stock_unit: 'unit' } }],
  ...over,
})

describe('groupCounterSales', () => {
  it('agrupa por folio y suma los totales por moneda', () => {
    const [t] = groupCounterSales([row()])
    expect(t.folio).toBe('MOST-1')
    expect(t.totals).toEqual([{ currency: 'CUP', amount: 100 }])
    expect(t.lines).toHaveLength(1)
    expect(t.lines[0]).toMatchObject({ name: 'Café', quantity: 2, unit_price: 50, currency: 'CUP', amount: 100 })
    expect(t.voided).toBe(false)
    expect(t.activeLegIds).toEqual([1])
  })

  it('une las monedas de un mismo folio en un solo ticket', () => {
    const tickets = groupCounterSales([
      row({ id: 1, currency: 'CUP', amount: 100 }),
      row({ id: 2, currency: 'USD', amount: 3, sale_items: [{ qty: 1, unit_price: 3, products: { name: 'Jugo' } }] }),
    ])
    expect(tickets).toHaveLength(1)
    const [t] = tickets
    expect(t.totals).toEqual([{ currency: 'CUP', amount: 100 }, { currency: 'USD', amount: 3 }])
    expect(t.lines).toHaveLength(2)
    expect(t.activeLegIds).toEqual([1, 2])
  })

  it('una moneda anulada no suma y la quita de las vivas; el ticket solo es anulado si TODAS lo están', () => {
    const tickets = groupCounterSales([
      row({ id: 1, currency: 'CUP', amount: 100, status: 'void' }),
      row({ id: 2, currency: 'USD', amount: 3, status: 'posted', sale_items: [] }),
    ])
    const [t] = tickets
    expect(t.totals).toEqual([{ currency: 'USD', amount: 3 }])
    expect(t.voided).toBe(false)
    expect(t.activeLegIds).toEqual([2])

    const [v] = groupCounterSales([row({ status: 'void' })])
    expect(v.voided).toBe(true)
    expect(v.activeLegIds).toEqual([])
  })

  it('ordena de más reciente a más antiguo', () => {
    const tickets = groupCounterSales([
      row({ id: 1, document_folio: 'MOST-1', date: '2026-12-19T10:00:00Z' }),
      row({ id: 2, document_folio: 'MOST-2', date: '2026-12-21T10:00:00Z' }),
    ])
    expect(tickets.map((t) => t.folio)).toEqual(['MOST-2', 'MOST-1'])
  })

  it('usa details.sold_at como fecha del ticket cuando existe', () => {
    const [t] = groupCounterSales([row({ details: { source: 'mostrador', sold_at: '2026-12-18T08:00:00Z' } })])
    expect(t.date).toBe('2026-12-18T08:00:00Z')
  })
})

describe('withinSalePeriod', () => {
  // «ahora» fijo: miércoles 17/12/2026 15:00 hora local.
  const now = new Date(2026, 11, 17, 15, 0, 0)
  const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).toISOString()

  it('«all» deja pasar todo, incluso sin fecha', () => {
    expect(withinSalePeriod(null, 'all', null, now)).toBe(true)
    expect(withinSalePeriod(at(2020, 1, 1), 'all', null, now)).toBe(true)
  })

  it('«day» = solo hoy', () => {
    expect(withinSalePeriod(at(2026, 12, 17, 9), 'day', null, now)).toBe(true)
    expect(withinSalePeriod(at(2026, 12, 16, 23), 'day', null, now)).toBe(false)
  })

  it('«week» = desde el lunes de esta semana', () => {
    // 17/12/2026 es jueves → la semana empieza el lunes 14/12. Domingo 13/12 queda fuera.
    expect(withinSalePeriod(at(2026, 12, 14, 0), 'week', null, now)).toBe(true)
    expect(withinSalePeriod(at(2026, 12, 13, 23), 'week', null, now)).toBe(false)
  })

  it('«month» = desde el día 1 del mes', () => {
    expect(withinSalePeriod(at(2026, 12, 1, 0), 'month', null, now)).toBe(true)
    expect(withinSalePeriod(at(2026, 11, 30, 23), 'month', null, now)).toBe(false)
  })

  it('«range» usa from/to inclusivos en fecha local', () => {
    const range = { from: '2026-12-10', to: '2026-12-12' }
    expect(withinSalePeriod(at(2026, 12, 10, 0), 'range', range, now)).toBe(true)
    expect(withinSalePeriod(at(2026, 12, 12, 23), 'range', range, now)).toBe(true)
    expect(withinSalePeriod(at(2026, 12, 9, 23), 'range', range, now)).toBe(false)
    expect(withinSalePeriod(at(2026, 12, 13, 0), 'range', range, now)).toBe(false)
    // Solo «from»: desde esa fecha en adelante.
    expect(withinSalePeriod(at(2026, 12, 20), 'range', { from: '2026-12-10' }, now)).toBe(true)
  })

  it('un periodo con fecha inválida no pasa (salvo «all»)', () => {
    expect(withinSalePeriod(null, 'day', null, now)).toBe(false)
  })
})

describe('buildSaleReceipt', () => {
  it('arma el comprobante con folio, líneas, totales y cliente', () => {
    const [t] = groupCounterSales([row({ details: { source: 'mostrador', customer_name: 'Ana', payment_method: 'cash' } })])
    const r = buildSaleReceipt(t, { businessName: 'Mi Negocio' })
    expect(r.folio).toBe('MOST-1')
    expect(r.businessName).toBe('Mi Negocio')
    expect(r.customerName).toBe('Ana')
    expect(r.totals).toEqual([{ currency: 'CUP', amount: 100, received: null, change: 0 }])
    expect(r.lines[0]).toMatchObject({ name: 'Café', quantity: 2 })
  })
})
