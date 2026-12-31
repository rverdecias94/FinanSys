import { describe, it, expect } from 'vitest'
import {
  buildPurchaseList, buildPurchaseMessage, cadenceText, filterBySupplier, linesToBuy,
  normalizeCoverDays, parsePurchaseQty, purchaseQtyLabel, supplierOptions, totalsByCurrency,
} from './purchaseSuggestions'

const row = (over = {}) => ({
  product_id: 1, name: 'Refresco', stock: 10, min_stock: 3, stock_unit: 'box', currency: 'USD',
  avg_cost: 7, last_cost: 8, last_supplier: 'Distribuidora Sol', purchase_unit: null, purchase_factor: null,
  days_with_stock: 30, out_days: 12, qty_sold: 60, qty_internal: 0,
  period_from: '2026-11-27', period_to: '2026-12-26', ...over,
})
const one = (over, cover = 15) => buildPurchaseList([row(over)], cover).items[0]

describe('buildPurchaseList', () => {
  it('ritmo × días − existencias', () => {
    expect(one()).toMatchObject({ group: 'buy', rate: 2, daysLeft: 5, suggestedQty: 20, status: 'days' })
  })
  it('un agotado usa solo los días en que hubo existencias', () => {
    expect(one({ stock: 0, days_with_stock: 14, qty_sold: 14, out_days: 6 }))
      .toMatchObject({ rate: 1, suggestedQty: 15, status: 'out', daysLeft: 0 })
  })
  it('suma el uso interno', () => {
    expect(one({ qty_sold: 45, qty_internal: 15 })).toMatchObject({ rate: 2, suggestedQty: 20 })
  })
  it('si alcanza, no aparece ni cuenta como falta de datos', () => {
    expect(buildPurchaseList([row({ stock: 30 })], 15)).toEqual({ items: [], noDataCount: 0 })
  })
  it('pocos datos: agotado o en su mínimo pide decidir, sin cantidad inventada', () => {
    expect(one({ stock: 0, out_days: 2 })).toMatchObject({ group: 'decide', status: 'out', suggestedQty: null, daysLeft: null })
    expect(one({ stock: 3, days_with_stock: 6 })).toMatchObject({ group: 'decide', status: 'low', suggestedQty: null })
    // Sin mínimo escrito vale 5, igual que el aviso de Alertas.
    expect(one({ stock: 5, min_stock: null, out_days: 0, qty_sold: 0 })).toMatchObject({ group: 'decide', status: 'low' })
  })
  it('umbral exacto: 7 días con existencias y 3 días con salidas ya bastan', () => {
    expect(one({ stock: 0, days_with_stock: 7, out_days: 3, qty_sold: 7 })).toMatchObject({ group: 'buy', suggestedQty: 15 })
  })
  it('pocos datos con existencias: solo se cuenta', () => {
    expect(buildPurchaseList([row({ out_days: 1 })], 15)).toEqual({ items: [], noDataCount: 1 })
  })
  it('redondea hacia arriba sin errores de decimales', () => {
    expect(one({ stock: 0, days_with_stock: 30, qty_sold: 3 }, 30).suggestedQty).toBe(3)
    expect(one({ stock: 0, days_with_stock: 30, qty_sold: 7 }).suggestedQty).toBe(4)
  })
  it('a granel conserva un decimal', () => {
    expect(one({ stock_unit: 'kg', stock: 0, days_with_stock: 30, qty_sold: 7.3 }).suggestedQty).toBe(3.7)
  })
  it('redondea a presentaciones completas (saco de 100 lb)', () => {
    const it = one({ stock_unit: 'lb', stock: 0, qty_sold: 250, purchase_unit: 'sack', purchase_factor: 100 })
    expect(it.suggestedQty).toBe(200)
    expect(purchaseQtyLabel(it, 200)).toBe('2 sacos (200 lb)')
    expect(purchaseQtyLabel(it, 150)).toBe('150 lb')
  })
  it('usa el último costo; si falta, el promedio; si tampoco, ninguno', () => {
    expect(one().unitCost).toBe(8)
    expect(one({ last_cost: null }).unitCost).toBe(7)
    expect(one({ last_cost: null, avg_cost: 0 }).unitCost).toBe(null)
  })
  it('descarta un último costo que quedó en otra moneda', () => {
    expect(one({ last_cost: 0.35, avg_cost: 2750 }).unitCost).toBe(2750)
    expect(one({ last_cost: 900, avg_cost: 2 }).unitCost).toBe(2)
    expect(one({ last_cost: 1000, avg_cost: 250 }).unitCost).toBe(1000)
  })
  it('ordena: agotados, luego los que menos alcanzan, y al final los que decide la persona', () => {
    const { items } = buildPurchaseList([
      row({ product_id: 1, name: 'A', stock: 20 }),
      row({ product_id: 2, name: 'B', stock: 0, out_days: 1 }),
      row({ product_id: 3, name: 'C', stock: 4 }),
      row({ product_id: 4, name: 'D', stock: 0 }),
    ], 15)
    expect(items.map((i) => i.id)).toEqual([4, 3, 1, 2])
  })
  it('tolera datos vacíos', () => {
    expect(buildPurchaseList(null, 15)).toEqual({ items: [], noDataCount: 0 })
  })
})

describe('cantidades y totales', () => {
  it('parsePurchaseQty acepta coma y rechaza media caja', () => {
    expect(parsePurchaseQty('2,5', 'kg')).toBe(2.5)
    expect(parsePurchaseQty('', 'box')).toBe(0)
    expect(parsePurchaseQty('12', 'box')).toBe(12)
    expect(parsePurchaseQty('2.5', 'box')).toBeNaN()
    expect(parsePurchaseQty('-1', 'box')).toBeNaN()
    expect(parsePurchaseQty('abc', 'box')).toBeNaN()
    expect(parsePurchaseQty('1.2345', 'kg')).toBeNaN()
  })
  it('la cantidad escrita manda; vacía o inválida saca la línea', () => {
    const { items } = buildPurchaseList([row(), row({ product_id: 2, stock: 0 })], 15)
    expect(linesToBuy(items, {}).map((l) => l.qty)).toEqual([30, 20])
    expect(linesToBuy(items, { 1: '5', 2: '' }).map((l) => [l.item.id, l.qty])).toEqual([[1, 5]])
    expect(linesToBuy(items, { 1: 'x', 2: '0' })).toEqual([])
  })
  it('nunca suma monedas distintas y avisa de las que no tienen costo', () => {
    const { items } = buildPurchaseList([
      row(), row({ product_id: 2, currency: 'CUP', last_cost: 100 }),
      row({ product_id: 3, last_cost: null, avg_cost: 0 }), row({ product_id: 4, last_cost: 0.1, avg_cost: 0.1 }),
    ], 15)
    expect(totalsByCurrency(linesToBuy(items, {}))).toEqual({
      totals: [{ currency: 'CUP', amount: 2000 }, { currency: 'USD', amount: 162 }], withoutCost: 1,
    })
  })
})

describe('proveedor', () => {
  const { items } = buildPurchaseList([
    row({ last_supplier: 'Sol' }), row({ product_id: 2, last_supplier: '  sol ' }),
    row({ product_id: 3, last_supplier: 'Mar' }), row({ product_id: 4, last_supplier: null }),
  ], 15)
  it('agrupa sin mirar mayúsculas ni espacios', () => {
    expect(supplierOptions(items).map((o) => [o.label, o.count])).toEqual([['Mar', 1], ['Sol', 2], ['Sin proveedor', 1]])
  })
  it('filtra', () => {
    const sol = supplierOptions(items)[1].value
    expect(filterBySupplier(items, sol).map((i) => i.id)).toEqual([1, 2])
    expect(filterBySupplier(items, 'all')).toHaveLength(4)
  })
})

describe('textos', () => {
  it('ritmo en palabras', () => {
    expect(cadenceText({ rate: 2, unit: 'box' })).toBe('Salen 2 cajas al día')
    expect(cadenceText({ rate: 0.35, unit: 'unit' })).toBe('Sale 1 unidad cada 3 días')
    expect(cadenceText({ rate: 0.35, unit: 'kg' })).toBe('Salen 0,35 kg al día')
    expect(cadenceText({ rate: 1, unit: 'box' })).toBe('Sale 1 caja al día')
  })
  it('mensaje de un proveedor, sin costos', () => {
    const { items } = buildPurchaseList([row()], 15)
    const text = buildPurchaseMessage(linesToBuy(items, {}), { dateLabel: '26/12/2026' })
    expect(text).toBe('*Lista de compra* · 26/12/2026\n\n*Distribuidora Sol*\n• Refresco: 20 cajas')
  })
  it('varios proveedores salen agrupados', () => {
    const { items } = buildPurchaseList([
      row(), row({ product_id: 2, name: 'Café', last_supplier: null }), row({ product_id: 3, name: 'Malta' }),
    ], 15)
    expect(buildPurchaseMessage(linesToBuy(items, {}), { dateLabel: 'hoy' })).toBe(
      '*Lista de compra* · hoy\n\n*Distribuidora Sol*\n• Malta: 20 cajas\n• Refresco: 20 cajas\n\n*Sin proveedor*\n• Café: 20 cajas')
  })
  it('días a cubrir: solo 7, 15 o 30', () => {
    expect([7, 30, 15, 99, null, '30'].map(normalizeCoverDays)).toEqual([7, 30, 15, 15, 15, 30])
  })
})
