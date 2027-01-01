import { describe, expect, it } from 'vitest'
import { buildProfitStats, buildReplacementProfit, costStatus, cupPerUnit, rateOn, soldOn } from './profitStats'
import { profitStatsSheets } from './statsExport'

const NOW = new Date(2026, 11, 31, 15)
const item = (id, name, qty, price, cost, avg = cost) => ({
  product_id: id, qty, unit_price: price, unit_cost: cost, products: { name, avg_cost: avg },
})
const sale = (id, currency, source, items, extra = {}) => ({
  id, currency, status: 'paid', date: '2026-12-30T00:00:00+00:00', details: source ? { source } : {}, sale_items: items, ...extra,
})
const build = (rows) => buildProfitStats(rows, { period: 30, now: NOW })

describe('buildProfitStats', () => {
  it('ganancia = vendido − costo guardado, separado por moneda y ordenado por producto', () => {
    const s = build([
      sale(1, 'CUP', 'mostrador', [item(1, 'Refresco', 3, 250, 200), item(2, 'Pan', 10, 50, 20)]),
      sale(2, 'USD', 'tienda', [item(3, 'Aceite', 2, 10, 7.5)]),
    ])
    const cup = s.totals.find((t) => t.currency === 'CUP')
    expect(cup).toMatchObject({ revenue: 1250, cost: 800, profit: 450 })
    expect(cup.margin).toBeCloseTo(0.36)
    expect(cup.products.map((p) => [p.name, p.profit])).toEqual([['Pan', 300], ['Refresco', 150]])
    expect(s.totals.find((t) => t.currency === 'USD').profit).toBe(5)
    expect(s.channels.map((c) => c.label)).toEqual(['Mostrador', 'Sitio Web'])
  })

  it('una venta por debajo del costo resta de la ganancia y se avisa con lo perdido', () => {
    const s = build([sale(1, 'CUP', 'mostrador', [item(1, 'Manteca', 1, 600, 958.13)])])
    expect(s.totals[0].profit).toBe(-358.13)
    expect(s.belowCost).toHaveLength(1)
    expect(s.belowCost[0].lost).toBe(358.13)
  })

  it('un costo dudoso o ausente no infla la ganancia: queda fuera y se avisa', () => {
    const s = build([sale(1, 'CUP', 'tienda', [
      item(1, 'Café', 1, 2500, 4), item(2, 'Agua', 2, 100, null), item(3, 'Pan', 1, 50, 20),
    ])])
    expect(s.totals[0].profit).toBe(30)
    expect(s.doubtful.map((p) => p.name)).toEqual(['Café'])
    expect(s.missingCost.map((p) => p.name)).toEqual(['Agua'])
    expect(s.excluded).toEqual([{ currency: 'CUP', value: 2700 }])
  })

  it('no cuenta ventas anuladas y compara con el periodo anterior', () => {
    const s = build([
      sale(1, 'CUP', null, [item(1, 'Pan', 1, 50, 20)]),
      sale(2, 'CUP', null, [item(1, 'Pan', 9, 50, 20)], { status: 'void' }),
      sale(3, 'CUP', null, [item(1, 'Pan', 1, 40, 20)], { date: '2026-11-20T00:00:00+00:00' }),
    ])
    expect(s.totals[0].profit).toBe(30)
    expect(s.channels[0].label).toBe('Otras ventas')
    expect(s.trend).toEqual([{ currency: 'CUP', current: 30, previous: 20, pct: 0.5 }])
  })

  it('un día sin hora no se corre al día anterior', () => {
    expect(soldOn({ date: '2026-12-02T00:00:00+00:00' })).toEqual(new Date(2026, 11, 2))
  })

  it('solo regalos: precio 0 con costo es pérdida, no costo dudoso', () => {
    expect(costStatus(0, 10)).toBe('ok')
  })
})

describe('si repones hoy', () => {
  const lines = build([
    sale(1, 'CUP', 'mostrador', [item(1, 'Refresco', 10, 1000, 800)]),
    sale(2, 'USD', 'mostrador', [item(2, 'Aceite', 1, 10, 5)]),
  ]).lines

  it('el costo en CUP sube con el dólar; lo vendido en USD no entra', () => {
    const r = buildReplacementProfit(lines, { purchaseRates: { 1: 800 }, currentRate: 1000 })
    expect(r).toMatchObject({ recorded: 2000, replacement: 10000, profit: 0, withoutRate: 0, products: 1 })
  })

  it('sin la tasa de compra usa el costo tal cual y lo dice', () => {
    expect(buildReplacementProfit(lines, { currentRate: 1000 })).toMatchObject({ profit: 2000, withoutRate: 1 })
  })

  it('sin tasa actual no se inventa nada', () => {
    expect(buildReplacementProfit(lines, { purchaseRates: { 1: 800 } })).toBeNull()
  })

  it('entiende las tasas guardadas en los dos sentidos', () => {
    expect(cupPerUnit(970)).toBe(970)
    expect(cupPerUnit(1 / 970)).toBeCloseTo(970)
    expect(cupPerUnit(0)).toBeNull()
    expect(rateOn([{ date: '2026-12-10', rate: 2 }, { date: '2026-12-01', rate: 1 }], '2026-12-05')).toBe(1)
  })
})

describe('Excel de ganancia', () => {
  const stats = build([sale(1, 'CUP', 'mostrador', [item(1, 'Pan', 1, 50, 20), item(2, 'Agua', 1, 10, 0)])])
  it('Negocio no lleva la hoja por canal; Élite sí', () => {
    expect(profitStatsSheets(stats, { period: 30 }).map((s) => s.name)).toEqual(['Resumen', 'Por producto', 'Avisos'])
    expect(profitStatsSheets(stats, { period: 30, isElite: true }).map((s) => s.name)).toContain('Por canal')
    expect(profitStatsSheets(stats, { period: 30 })[2].rows[0]).toMatchObject({ Producto: 'Agua', Aviso: 'Sin costo registrado' })
  })
})
