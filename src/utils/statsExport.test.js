import { describe, it, expect } from 'vitest'
import { buildStoreStats } from './storeStats'
import { buildPosStats } from './posStats'
import { posStatsSheets, statsFilename, storeStatsSheets } from './statsExport'

const NOW = new Date(2026, 11, 13, 15, 0, 0)
const at = (day, h) => new Date(2026, 11, day, h, 0, 0).toISOString()

describe('statsExport', () => {
  it('Sitio Web: resumen con ventas por moneda y hojas de día, hora y productos', () => {
    const stats = buildStoreStats([{
      id: 1, status: 'accepted', created_at: at(12, 9), updated_at: at(12, 10), delivery_method: 'pickup',
      items: [{ product_name: 'Café', quantity: 2, unit_price: 100, currency: 'CUP' }],
    }], { days: 7, now: NOW })
    const sheets = storeStatsSheets(stats, { days: 7 })
    expect(sheets.map((s) => s.name)).toEqual(['Resumen', 'Pedidos por día', 'Pedidos por hora', 'Productos más pedidos', 'Zonas de envío'])
    const resumen = sheets[0].rows
    expect(resumen.find((r) => r.Indicador === 'Pedidos recibidos').Valor).toBe(1)
    expect(resumen.find((r) => r.Indicador === 'Ventas aceptadas')).toMatchObject({ Valor: 200, Moneda: 'CUP' })
    expect(sheets[1].rows).toHaveLength(7)
    expect(sheets[2].rows).toHaveLength(24)
    expect(sheets[3].rows[0]).toMatchObject({ Producto: 'Café', Unidades: 2, Moneda: 'CUP', Importe: 200 })
  })

  it('Mostrador: tickets, vendido y medios de cobro', () => {
    const stats = buildPosStats([{
      id: 1, type: 'income', amount: 500, currency: 'CUP', status: 'paid', date: at(12, 11), document_folio: 'M-1',
      details: { source: 'mostrador', payment_method: 'cash' }, sale_items: [{ qty: 1, unit_price: 500, products: { name: 'Pan' } }],
    }], { days: 7, now: NOW })
    const sheets = posStatsSheets(stats, { days: 7 })
    expect(sheets[0].rows.find((r) => r.Indicador === 'Vendido')).toMatchObject({ Valor: 500, Moneda: 'CUP' })
    expect(sheets[3].rows).toEqual([{ 'Medio de cobro': 'Efectivo', Tickets: 1 }])
  })

  it('el nombre del archivo lleva el periodo y la fecha', () => {
    expect(statsFilename('sitio-web', 30, NOW)).toBe('estadisticas-sitio-web-30-dias-2026-12-13')
  })
})

describe('Mes actual en el Excel', () => {
  it('el archivo y el resumen dicen «mes actual»', () => {
    expect(statsFilename('mostrador', 'month', NOW)).toBe('estadisticas-mostrador-mes-actual-2026-12-13')
    const stats = buildPosStats([], { period: 'month', now: NOW })
    expect(posStatsSheets(stats, { period: 'month' })[0].rows[0]).toMatchObject({ Indicador: 'Periodo', Valor: 'Mes actual' })
  })
})
