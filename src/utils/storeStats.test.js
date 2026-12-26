import { describe, it, expect } from 'vitest'
import { buildStoreStats } from './storeStats'
import { countsPerDay, formatDuration, median, periodDayKeys } from './statsCommon'

const NOW = new Date(2026, 11, 13, 15, 0, 0) // 13-dic-2026 15:00 local
const at = (day, h, m = 0) => new Date(2026, 11, day, h, m, 0).toISOString()
const order = (o) => ({ status: 'accepted', delivery_method: 'pickup', items: [], ...o })

describe('statsCommon', () => {
  it('periodDayKeys devuelve todos los días del periodo hasta hoy', () => {
    const keys = periodDayKeys(7, NOW)
    expect(keys).toHaveLength(7)
    expect(keys[0]).toBe('2026-12-07')
    expect(keys[6]).toBe('2026-12-13')
  })
  it('countsPerDay incluye días en cero y descarta fechas fuera del periodo', () => {
    const r = countsPerDay([at(13, 10), at(13, 11), at(9, 8), at(1, 8)], 7, NOW)
    expect(r.find((d) => d.key === '2026-12-13').value).toBe(2)
    expect(r.find((d) => d.key === '2026-12-09').value).toBe(1)
    expect(r.find((d) => d.key === '2026-12-10').value).toBe(0)
    expect(r.reduce((s, d) => s + d.value, 0)).toBe(3)
  })
  it('mediana y duración legible', () => {
    expect(median([5, 1, 9])).toBe(5)
    expect(median([1, 3, 5, 7])).toBe(4)
    expect(median([])).toBeNull()
    expect(formatDuration(0.2)).toBe('menos de 1 min')
    expect(formatDuration(45)).toBe('45 min')
    expect(formatDuration(200)).toBe('3 h 20 min')
    expect(formatDuration(3000)).toBe('2 d 2 h')
    expect(formatDuration(null)).toBe('—')
  })
})

describe('buildStoreStats', () => {
  const orders = [
    order({ created_at: at(13, 9), updated_at: at(13, 9, 10), items: [
      { product_name: 'Café', quantity: 2, unit_price: 3, currency: 'USD' },
      { product_name: 'Pan', quantity: 1, unit_price: 100, currency: 'CUP' },
    ] }),
    order({ created_at: at(12, 9), updated_at: at(12, 10), delivery_method: 'shipping', delivery_zone_label: 'Vedado',
      items: [{ product_name: 'Café', quantity: 4, unit_price: 3, currency: 'USD' }] }),
    order({ status: 'rejected', created_at: at(11, 20), updated_at: at(11, 20, 30), delivery_method: 'shipping', delivery_zone_label: 'Vedado',
      items: [{ product_name: 'Té', quantity: 1, unit_price: 2, currency: 'USD' }] }),
    order({ status: 'pending', created_at: at(13, 14), updated_at: at(13, 14), items: [{ product_name: 'Té', quantity: 9, unit_price: 2, currency: 'USD' }] }),
  ]
  const s = buildStoreStats(orders, { days: 7, now: NOW })

  it('cuenta pedidos por estado y calcula la tasa de aceptación solo sobre los resueltos', () => {
    expect(s).toMatchObject({ total: 4, pending: 1, accepted: 2, rejected: 1 })
    expect(s.acceptanceRate).toBeCloseTo(2 / 3)
  })
  it('suma ventas por moneda (solo aceptados) sin mezclarlas y calcula el ticket promedio', () => {
    const usd = s.sales.find((x) => x.currency === 'USD')
    const cup = s.sales.find((x) => x.currency === 'CUP')
    expect(usd).toMatchObject({ value: 6 + 12, orders: 2, average: 9 })
    expect(cup).toMatchObject({ value: 100, orders: 1, average: 100 })
  })
  it('tiempo típico de respuesta = mediana de los resueltos', () => {
    // 10 min, 60 min, 30 min → mediana 30
    expect(s.medianResponseMinutes).toBe(30)
  })
  it('top de productos por unidades en pedidos aceptados', () => {
    expect(s.topProducts[0]).toMatchObject({ label: 'Café', value: 6 })
    expect(s.topProducts.map((p) => p.label)).not.toContain('Té')
    expect(s.topProducts[0].revenue).toEqual([{ currency: 'USD', value: 18 }])
  })
  it('recogida vs envío y zonas', () => {
    expect(s.delivery).toEqual({ pickup: 2, shipping: 2 })
    expect(s.topZones).toEqual([{ label: 'Vedado', value: 2 }])
  })
  it('pedidos por día y por hora', () => {
    expect(s.perDay.find((d) => d.key === '2026-12-13').value).toBe(2)
    expect(s.perHour).toHaveLength(24)
    expect(s.perHour[9].value).toBe(2)
  })
  it('ventas netas: resta el cupón y dice cuánto se descontó', () => {
    const r = buildStoreStats([
      order({ created_at: at(13, 9), updated_at: at(13, 10), items: [
        { product_name: 'Café', quantity: 2, unit_price: 900, discount: 180, currency: 'CUP' },
        { product_name: 'Pan', quantity: 1, unit_price: 80, discount: 0, currency: 'CUP' },
      ] }),
      order({ status: 'rejected', created_at: at(13, 9), updated_at: at(13, 10), items: [
        { product_name: 'Café', quantity: 1, unit_price: 900, discount: 90, currency: 'CUP' }] }),
    ], { days: 7, now: NOW })
    expect(r.sales).toEqual([{ currency: 'CUP', value: 1700, orders: 1, average: 1700 }])
    expect(r.couponDiscounts).toEqual([{ currency: 'CUP', amount: 180 }])
    expect(r.topProducts[0].revenue).toEqual([{ currency: 'CUP', value: 1620 }])
  })
  it('sin pedidos no revienta', () => {
    const e = buildStoreStats([], { days: 30, now: NOW })
    expect(e).toMatchObject({ total: 0, acceptanceRate: null, sales: [], medianResponseMinutes: null, topProducts: [] })
  })
})

describe('tendencia frente al periodo anterior', () => {
  const item = (price, qty = 1) => [{ product_name: 'Café', quantity: qty, unit_price: price, currency: 'CUP' }]
  it('compara las ventas aceptadas con los mismos días anteriores', () => {
    const orders = [
      order({ id: 1, created_at: at(12, 9), updated_at: at(12, 9, 5), items: item(150) }), // actual
      order({ id: 2, created_at: at(2, 9), updated_at: at(2, 9, 5), items: item(100) }), // anterior (7 d: 30 nov–6 dic)
    ]
    const s = buildStoreStats(orders, { days: 7, now: NOW })
    expect(s.total).toBe(1) // el periodo anterior no cuenta en las cifras actuales
    expect(s.trend).toEqual([{ currency: 'CUP', current: 150, previous: 100, pct: 0.5 }])
  })
  it('sin ventas antes no hay porcentaje', () => {
    const s = buildStoreStats([order({ id: 1, created_at: at(12, 9), updated_at: at(12, 9, 5), items: item(80) })], { days: 7, now: NOW })
    expect(s.trend[0]).toMatchObject({ currency: 'CUP', current: 80, previous: 0, pct: null })
  })
})

describe('Mes actual', () => {
  const item = (price) => [{ product_name: 'Café', quantity: 1, unit_price: price, currency: 'CUP' }]
  it('cuenta solo desde el día 1 y compara con los mismos días del mes anterior', () => {
    const orders = [
      order({ id: 1, created_at: at(2, 9), updated_at: at(2, 10), items: item(300) }), // este mes (1–13 dic)
      order({ id: 2, created_at: new Date(2026, 10, 30, 9).toISOString(), updated_at: new Date(2026, 10, 30, 10).toISOString(), items: item(999) }), // 30 nov: fuera del mes y fuera de 1–13 nov
      order({ id: 3, created_at: new Date(2026, 10, 5, 9).toISOString(), updated_at: new Date(2026, 10, 5, 10).toISOString(), items: item(100) }), // 5 nov: mes anterior, mismo tramo
    ]
    const s = buildStoreStats(orders, { period: 'month', now: NOW })
    expect(s.total).toBe(1)
    expect(s.perDay).toHaveLength(13) // 1..13 de diciembre
    expect(s.perDay[0].key).toBe('2026-12-01')
    expect(s.trend).toEqual([{ currency: 'CUP', current: 300, previous: 100, pct: 2 }])
  })
})
