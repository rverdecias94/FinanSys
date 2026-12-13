import { describe, it, expect, beforeEach } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import {
  applyOptimisticMovementCreate,
  applyOptimisticProductCreate,
  applyOptimisticProductUpdate,
  applyOptimisticStockDelta,
  buildPendingMovementRow,
  buildPendingProductRow,
  clearOptimisticMovement,
  clearOptimisticProduct,
  findProductInCache,
  restoreProductStock,
  serializeProductPayload,
} from './optimisticWarehouse'

describe('optimisticWarehouse', () => {
  let qc

  beforeEach(() => {
    qc = new QueryClient()
  })

  it('serializeProductPayload conserva unidades empaquetadas nuevas y sus unidades por empaque', () => {
    const sack = serializeProductPayload({ name: 'Arroz', stock_unit: 'sack', units_per_box: '50' })
    expect(sack).toMatchObject({ stock_unit: 'sack', units_per_box: 50 })
    const unit = serializeProductPayload({ name: 'Clavo', stock_unit: 'unit', units_per_box: '50' })
    expect(unit).toMatchObject({ stock_unit: 'unit' })
    expect(unit.units_per_box).toBeNull()
    expect(serializeProductPayload({ name: 'X', stock_unit: 'raro' }).stock_unit).toBe('unit')
    expect(buildPendingProductRow({ client_uuid: 'u', stock_unit: 'parle' }).stock_unit).toBe('parle')
  })

  it('serializeProductPayload guarda el cupo de venta solo si el producto se vende', () => {
    expect(serializeProductPayload({ name: 'Aceite', is_for_sale: true, sale_quota: '8' }).sale_quota).toBe(8)
    expect(serializeProductPayload({ name: 'Aceite', is_for_sale: true, sale_quota: 0 }).sale_quota).toBe(0)
    expect(serializeProductPayload({ name: 'Aceite', is_for_sale: true, sale_quota: '' }).sale_quota).toBeNull()
    expect(serializeProductPayload({ name: 'Aceite', is_for_sale: true }).sale_quota).toBeNull()
    expect(serializeProductPayload({ name: 'Cocina', is_for_sale: false, sale_quota: 8 }).sale_quota).toBeNull()
  })

  it('serializeProductPayload limpia y serializa', () => {
    const out = serializeProductPayload({
      name: '  Tornillo ',
      category: 'Ferretería',
      unit_price: '1.5',
      stock: 99,
      sku: '  T-1  ',
      client_uuid: 'p-1',
    })
    expect(out.name).toBe('Tornillo')
    expect(out.unit_price).toBe(1.5)
    expect(out.sku).toBe('T-1')
    expect(out.stock).toBe(99)
    expect(out.client_uuid).toBe('p-1')
  })

  it('create producto optimista no duplica y se limpia', () => {
    const key = ['warehouse', 'products', 'biz', { search: '', category: 'all' }, 'rl-page', 1, 5]
    qc.setQueryData(key, { data: [], count: 0 })
    const payload = serializeProductPayload({
      name: 'Caja',
      category: 'Otros',
      unit_price: 5,
      stock: 3,
      client_uuid: 'p-2',
    })
    const row = buildPendingProductRow(payload, { businessId: 'biz' })
    applyOptimisticProductCreate(qc, row)
    applyOptimisticProductCreate(qc, row)
    expect(qc.getQueryData(key).data).toHaveLength(1)
    expect(qc.getQueryData(key).data[0].stock).toBe(3)
    clearOptimisticProduct(qc, 'p-2')
    expect(qc.getQueryData(key).data).toHaveLength(0)
  })

  it('stock delta y restore sobre productsSelection', () => {
    const key = ['warehouse', 'productsSelection', 'biz']
    qc.setQueryData(key, [{ id: 7, name: 'A', stock: 10 }])
    applyOptimisticStockDelta(qc, 7, 'out', 3)
    expect(findProductInCache(qc, 7).stock).toBe(7)
    restoreProductStock(qc, 7, 10)
    expect(findProductInCache(qc, 7).stock).toBe(10)
  })

  it('movimiento pendiente no duplica y se limpia', () => {
    const key = ['warehouse', 'movements', 'biz', { type: 'all', productId: 'all' }, 'rl-page', 1, 5]
    qc.setQueryData(key, { data: [], count: 0 })
    const row = buildPendingMovementRow({
      product: { name: 'A', category: 'X', stock: 12, sku: null, currency: 'USD' },
      productId: 7,
      qty: 2,
      type: 'in',
      clientUuid: 'm-1',
      resultingStock: 12,
      businessId: 'biz',
    })
    applyOptimisticMovementCreate(qc, row)
    applyOptimisticMovementCreate(qc, row)
    expect(qc.getQueryData(key).data).toHaveLength(1)
    clearOptimisticMovement(qc, 'm-1')
    expect(qc.getQueryData(key).data).toHaveLength(0)
  })

  it('product update online no marca _pending; offline sí', () => {
    const key = ['warehouse', 'products', 'biz', { search: '', category: 'all' }, 'rl-page', 1, 5]
    qc.setQueryData(key, { data: [{ id: 3, name: 'Viejo', stock: 1 }], count: 1 })
    applyOptimisticProductUpdate(qc, 3, { name: 'Nuevo' })
    expect(findProductInCache(qc, 3).name).toBe('Nuevo')
    expect(findProductInCache(qc, 3)._pending).toBe(false)

    applyOptimisticProductUpdate(qc, 3, { name: 'Cola' }, { pending: true })
    expect(findProductInCache(qc, 3)._pending).toBe(true)
  })
})
