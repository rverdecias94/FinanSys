import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  MAX_ORDER_QTY, describeCartChanges, isAtMax, lowStockQty,
  productMaxQty, reconcileCart, storeOrderErrorMessage,
} from './storeStock'

describe('productMaxQty', () => {
  it('agotado → 0', () => {
    expect(productMaxQty({ sold_out: true, max_qty: 5 })).toBe(0)
    expect(productMaxQty(null)).toBe(0)
  })
  it('usa max_qty del servidor', () => {
    expect(productMaxQty({ max_qty: 7 })).toBe(7)
    expect(productMaxQty({ max_qty: '3', low_stock_qty: 3 })).toBe(3)
  })
  it('compatibilidad: sin max_qty cae en low_stock_qty y luego en 99', () => {
    expect(productMaxQty({ low_stock_qty: 2 })).toBe(2)
    expect(productMaxQty({})).toBe(MAX_ORDER_QTY)
  })
  it('nunca supera el tope general', () => {
    expect(productMaxQty({ max_qty: 500 })).toBe(99)
  })
})

describe('lowStockQty / isAtMax', () => {
  it('lowStockQty solo cuando el servidor lo manda y hay stock', () => {
    expect(lowStockQty({ low_stock_qty: 3 })).toBe(3)
    expect(lowStockQty({ low_stock_qty: null })).toBeNull()
    expect(lowStockQty({ sold_out: true, low_stock_qty: 3 })).toBeNull()
  })
  it('isAtMax solo con tope real', () => {
    expect(isAtMax({ max_qty: 3 }, 3)).toBe(true)
    expect(isAtMax({ max_qty: 3 }, 2)).toBe(false)
    expect(isAtMax({ max_qty: 99 }, 99)).toBe(false)
    expect(isAtMax({ sold_out: true }, 1)).toBe(false)
  })
})

describe('reconcileCart', () => {
  const products = [
    { id: '1', name: 'Refresco', max_qty: 4 },
    { id: '2', name: 'Pan', max_qty: 99 },
    { id: '3', name: 'Agua', sold_out: true, max_qty: 0 },
  ]

  it('no cambia nada si todo cabe', () => {
    const { cart, changes } = reconcileCart({ 1: 2, 2: 10 }, products)
    expect(cart).toEqual({ 1: 2, 2: 10 })
    expect(changes).toEqual([])
  })

  it('baja cantidades que exceden y quita agotados o inexistentes', () => {
    const { cart, changes } = reconcileCart({ 1: 6, 3: 1, 9: 2 }, products)
    expect(cart).toEqual({ 1: 4 })
    expect(changes.map((c) => [c.id, c.kind, c.to])).toEqual([
      ['1', 'reduced', 4],
      ['3', 'removed', 0],
      ['9', 'removed', 0],
    ])
  })

  it('describeCartChanges redacta en español', () => {
    const { changes } = reconcileCart({ 1: 6, 3: 1 }, products)
    expect(describeCartChanges(changes)).toBe(
      'Ajustamos tu carrito: de Refresco solo quedan 4; Agua ya no está disponible y se quitó.',
    )
    expect(describeCartChanges([])).toBe('')
  })
})

describe('storeOrderErrorMessage', () => {
  it('deja pasar los mensajes de negocio P0001 y 22023', () => {
    expect(storeOrderErrorMessage({ code: 'P0001', message: 'Solo quedan 1 disponibles de "X". Ajusta la cantidad.' }))
      .toBe('Solo quedan 1 disponibles de "X". Ajusta la cantidad.')
    expect(storeOrderErrorMessage({ code: '22023', message: 'Indica la dirección de entrega' }))
      .toBe('Indica la dirección de entrega')
  })
  it('otros errores usan el traductor genérico', () => {
    expect(storeOrderErrorMessage({ code: '500', message: 'boom' }, () => 'genérico')).toBe('genérico')
  })
})

describe('migración 20261209_tienda_reserva_stock.sql', () => {
  const sql = readFileSync(
    join(import.meta.dirname, '..', '..', 'supabase', 'migrations', '20261209_tienda_reserva_stock.sql'),
    'utf8',
  )
  it('reserva por pedidos pendientes', () => {
    expect(sql).toMatch(/o\.status = 'pending'/)
  })
  it('bloquea productos en orden estable para serializar y evitar interbloqueos', () => {
    expect(sql).toMatch(/ORDER BY product_id/)
    expect(sql).toMatch(/FOR UPDATE;/)
    // El bloqueo de productos ocurre antes de numerar/insertar el pedido.
    expect(sql.indexOf('FOR UPDATE;')).toBeLessThan(sql.indexOf('pg_advisory_xact_lock'))
  })
  it('conserva la firma de 9 args y los grants públicos', () => {
    expect(sql).toMatch(/submit_public_catalog_order\(text,text,text,text,jsonb,text,text,text,bigint\)\s+TO anon, authenticated/)
    expect(sql).toMatch(/get_store\(text\) TO anon, authenticated/)
  })
  it('publica max_qty y no toca accept_store_order', () => {
    expect(sql).toMatch(/'max_qty',\s+LEAST\(av\.qty, 99\)/)
    expect(sql).not.toMatch(/FUNCTION public\.accept_store_order/)
  })
})

describe('migración — URL de avisos de pedidos', () => {
  const sql = readFileSync(
    join(import.meta.dirname, '..', '..', 'supabase', 'migrations', '20261209_tienda_reserva_stock.sql'),
    'utf8',
  )
  it('los triggers de pedidos y los avisos guardados apuntan a ?tab=orders', () => {
    expect(sql.match(/'\/mi-tienda\?tab=orders',/g)).toHaveLength(2)
    expect(sql).toMatch(/UPDATE public\.notifications[\s\S]*type LIKE 'store_order%'[\s\S]*action_url = '\/mi-tienda'/)
  })
})
