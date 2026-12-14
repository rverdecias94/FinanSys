import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  MAX_ORDER_QTY, describeCartChanges, formatStoreQty, isAtMax, isMeasureProduct, lowStockLabel, lowStockQty,
  productMaxQty, reconcileCart, stepWeight, storeOrderErrorMessage,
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

describe('venta por peso en la tienda (kg, lb, litro)', () => {
  const arroz = { id: 1, name: 'Arroz', stock_unit: 'kg', max_qty: '12.500', low_stock_qty: null }
  const caja = { id: 2, name: 'Galletas', stock_unit: 'box', max_qty: 7 }

  it('reconoce medidas y formatea con unidad y sin ceros de más', () => {
    expect(isMeasureProduct(arroz)).toBe(true)
    expect(isMeasureProduct(caja)).toBe(false)
    expect(formatStoreQty('2.500', arroz)).toBe('2.5 kg')
    expect(formatStoreQty(1, { stock_unit: 'liter' })).toBe('1 litro')
    expect(formatStoreQty('3.000', caja)).toBe('3')
  })

  it('el tope a granel conserva 3 decimales; el resto no cambia', () => {
    expect(productMaxQty(arroz)).toBe(12.5)
    expect(productMaxQty({ ...arroz, max_qty: 4.0004 })).toBe(4)
    expect(productMaxQty({ ...arroz, max_qty: 500 })).toBe(99)
    expect(productMaxQty(caja)).toBe(7)
  })

  it('+/− avanza de medio en medio, no pasa del tope y llega a 0 (quita la línea)', () => {
    expect(stepWeight(1, 1, 12.5)).toBe(1.5)
    expect(stepWeight(1.233, 1, 12.5)).toBe(1.733)
    expect(stepWeight(12.2, 1, 12.5)).toBe(12.5)
    expect(stepWeight(1.5, -1, 12.5)).toBe(1)
    expect(stepWeight(0.5, -1, 12.5)).toBe(0)
    expect(stepWeight(0.25, -1, 12.5)).toBe(0)
    expect(stepWeight(0.1, 1, 12.5)).toBe(0.6) // sin ruido de coma flotante
  })

  it('«Quedan N» a granel lleva unidad y nunca dice «Última unidad»', () => {
    expect(lowStockLabel({ ...arroz, low_stock_qty: '1.000' })).toBe('Quedan 1 kg')
    expect(lowStockLabel({ ...arroz, low_stock_qty: 2.5 })).toBe('Quedan 2.5 kg')
    expect(lowStockLabel({ ...caja, low_stock_qty: 1 })).toBe('Última unidad')
    expect(lowStockLabel({ ...caja, low_stock_qty: 3 })).toBe('Quedan 3')
    expect(lowStockLabel(arroz)).toBeNull()
  })

  it('al recortar el carrito el aviso lleva la unidad', () => {
    const { cart, changes } = reconcileCart({ 1: 20, 2: 9 }, [arroz, caja])
    expect(cart).toEqual({ 1: 12.5, 2: 7 })
    expect(describeCartChanges(changes)).toBe(
      'Ajustamos tu carrito: de Arroz solo quedan 12.5 kg; de Galletas solo quedan 7.',
    )
  })
})
