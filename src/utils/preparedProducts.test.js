import { describe, expect, it } from 'vitest'
import {
  PREPARED_CATEGORIES,
  SALE_CHANNELS,
  channelAllowsCounter,
  channelAllowsStore,
  filterWarehouseProducts,
  isPrepared,
  normalizeSaleChannel,
  parseCounter,
  preparedStatus,
  validatePreparedForm,
} from './preparedProducts'

describe('canal de venta', () => {
  it('ofrece los tres canales, «ambos» primero', () => {
    expect(SALE_CHANNELS.map((c) => c.value)).toEqual(['all', 'store', 'counter'])
  })

  it('valores desconocidos o vacíos caen en «all»', () => {
    expect(normalizeSaleChannel(undefined)).toBe('all')
    expect(normalizeSaleChannel('xx')).toBe('all')
    expect(normalizeSaleChannel('store')).toBe('store')
  })

  it('decide dónde se vende', () => {
    expect(channelAllowsStore('all')).toBe(true)
    expect(channelAllowsStore('store')).toBe(true)
    expect(channelAllowsStore('counter')).toBe(false)
    expect(channelAllowsCounter('all')).toBe(true)
    expect(channelAllowsCounter('counter')).toBe(true)
    expect(channelAllowsCounter('store')).toBe(false)
    // sin columna (BD antigua) = comportamiento de siempre
    expect(channelAllowsStore(undefined)).toBe(true)
    expect(channelAllowsCounter(null)).toBe(true)
  })
})

describe('isPrepared / filtro de Almacén', () => {
  it('solo is_prepared === true cuenta como elaborado', () => {
    expect(isPrepared({ is_prepared: true })).toBe(true)
    expect(isPrepared({ is_prepared: false })).toBe(false)
    expect(isPrepared({})).toBe(false)
    expect(isPrepared(null)).toBe(false)
  })

  it('filterWarehouseProducts quita los elaborados y conserva el resto', () => {
    const list = [{ id: 1 }, { id: 2, is_prepared: true }, { id: 3, is_prepared: false }]
    expect(filterWarehouseProducts(list).map((p) => p.id)).toEqual([1, 3])
    expect(filterWarehouseProducts(null)).toEqual([])
  })
})

describe('parseCounter («cuántos tengo hoy»)', () => {
  it('acepta enteros y decimales ≥ 0', () => {
    expect(parseCounter('30')).toEqual({ value: 30, error: null })
    expect(parseCounter('0')).toEqual({ value: 0, error: null })
    expect(parseCounter('2,5')).toEqual({ value: 2.5, error: null })
  })

  it('rechaza vacío, negativos, texto y exceso', () => {
    expect(parseCounter('').error).toBeTruthy()
    expect(parseCounter(null).error).toBeTruthy()
    expect(parseCounter('-1').error).toBeTruthy()
    expect(parseCounter('abc').error).toBeTruthy()
    expect(parseCounter('1000000').error).toBeTruthy()
    expect(parseCounter('1.2345').error).toBeTruthy()
  })
})

describe('preparedStatus (feedback «quedan N»)', () => {
  it('agotado cuando el contador llega a 0 o menos', () => {
    expect(preparedStatus({ stock: 0, min_stock: 5 })).toMatchObject({ kind: 'out', remaining: 0 })
    expect(preparedStatus({ stock: -2 })).toMatchObject({ kind: 'out', remaining: 0 })
    expect(preparedStatus({})).toMatchObject({ kind: 'out', remaining: 0 })
  })

  it('poco cuando queda ≤ umbral (por defecto 5)', () => {
    expect(preparedStatus({ stock: 5, min_stock: 5 })).toMatchObject({ kind: 'low', remaining: 5 })
    expect(preparedStatus({ stock: 3 })).toMatchObject({ kind: 'low', remaining: 3 })
    expect(preparedStatus({ stock: 3, min_stock: 2 })).toMatchObject({ kind: 'ok', remaining: 3 })
  })

  it('ok cuando queda más que el umbral', () => {
    expect(preparedStatus({ stock: 18, min_stock: 5 })).toMatchObject({ kind: 'ok', remaining: 18 })
  })

  it('umbral 0 = nunca «poco»', () => {
    expect(preparedStatus({ stock: 1, min_stock: 0 })).toMatchObject({ kind: 'ok' })
  })
})

describe('validatePreparedForm', () => {
  const base = {
    name: ' Café con leche ',
    price: '150',
    currency: 'CUP',
    category: 'Bebidas',
    stock_unit: 'cup',
    counter: '30',
    sale_channel: 'all',
    min_stock: '',
    cost: '',
  }

  it('arma el payload válido con los valores fijos de un elaborado', () => {
    const { errors, payload } = validatePreparedForm(base)
    expect(errors).toEqual({})
    expect(payload).toMatchObject({
      name: 'Café con leche',
      unit_price: 150,
      currency: 'CUP',
      category: 'Bebidas',
      stock_unit: 'cup',
      stock: 30,
      min_stock: 5,
      avg_cost: 0,
      is_for_sale: true,
      is_prepared: true,
      sale_channel: 'all',
      sale_quota: null,
      units_per_box: null,
    })
  })

  it('costo y umbral opcionales se respetan cuando se escriben', () => {
    const { payload } = validatePreparedForm({ ...base, cost: '40', min_stock: '8', sale_channel: 'counter' })
    expect(payload).toMatchObject({ avg_cost: 40, min_stock: 8, sale_channel: 'counter' })
  })

  it('exige nombre, precio > 0, moneda, categoría y contador', () => {
    const { errors, payload } = validatePreparedForm({
      ...base, name: '  ', price: '0', currency: '', category: '', counter: '',
    })
    expect(payload).toBeNull()
    expect(Object.keys(errors).sort()).toEqual(['category', 'counter', 'currency', 'name', 'price'])
  })

  it('valida costo y umbral cuando se escriben', () => {
    const { errors } = validatePreparedForm({ ...base, cost: '-3', min_stock: 'x' })
    expect(errors.cost).toBeTruthy()
    expect(errors.min_stock).toBeTruthy()
  })

  it('la unidad desconocida cae en «unit»', () => {
    const { payload } = validatePreparedForm({ ...base, stock_unit: 'zzz' })
    expect(payload.stock_unit).toBe('unit')
  })

  it('categorías propias de elaborados', () => {
    expect(PREPARED_CATEGORIES).toContain('Bebidas')
    expect(PREPARED_CATEGORIES).toContain('Comida')
  })
})
