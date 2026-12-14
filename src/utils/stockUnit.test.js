import { describe, expect, it } from 'vitest'
import {
  PREPARED_STOCK_UNITS,
  STOCK_UNITS,
  isMeasureUnit,
  isPackagedUnit,
  isStockUnitCheckError,
  normalizeStockUnit,
  normalizeUnitsPerBox,
  perPieceFromBox,
  stockUnitLabel,
  stockUnitPlural,
  stockUnitShort,
  unitsPerLabel,
} from './stockUnit'

describe('stockUnit', () => {
  it('normaliza unidad por defecto', () => {
    expect(normalizeStockUnit(null)).toBe('unit')
    expect(normalizeStockUnit(undefined)).toBe('unit')
    expect(normalizeStockUnit('box')).toBe('box')
  })

  it('valores desconocidos caen en unit', () => {
    expect(normalizeStockUnit('xyz')).toBe('unit')
    expect(normalizeStockUnit('')).toBe('unit')
    expect(normalizeStockUnit('toString')).toBe('unit')
  })

  it('units_per_box solo aplica a unidades empaquetadas', () => {
    expect(normalizeUnitsPerBox('unit', 24)).toBe(null)
    expect(normalizeUnitsPerBox('box', 24)).toBe(24)
    expect(normalizeUnitsPerBox('box', '')).toBe(null)
    expect(normalizeUnitsPerBox('sack', 50)).toBe(50)
    expect(normalizeUnitsPerBox('parle', '6')).toBe(6)
    expect(normalizeUnitsPerBox('bag', 0)).toBe(null)
    expect(normalizeUnitsPerBox('container', -3)).toBe(null)
  })

  it('equivale caja → por pieza', () => {
    expect(perPieceFromBox(28, 24)).toBe(1.17)
    expect(stockUnitShort('box')).toBe('caja')
  })

  it('regresión unit/box: etiquetas idénticas a las de siempre', () => {
    expect(stockUnitShort('unit')).toBe('unidad')
    expect(stockUnitPlural('unit')).toBe('unidades')
    expect(stockUnitLabel('unit')).toBe('unidad / pieza')
    expect(stockUnitShort('box')).toBe('caja')
    expect(stockUnitPlural('box')).toBe('cajas')
    expect(stockUnitLabel('box')).toBe('caja')
    expect(STOCK_UNITS[0]).toMatchObject({ value: 'unit', label: 'Unidad / pieza' })
    expect(STOCK_UNITS[1]).toMatchObject({ value: 'box', label: 'Caja' })
  })

  it('incluye las unidades pedidas con singular y plural', () => {
    const byValue = Object.fromEntries(STOCK_UNITS.map((u) => [u.value, u]))
    expect(byValue.container).toMatchObject({ label: 'Contenedor' })
    expect(byValue.parle).toMatchObject({ label: 'Parle' })
    expect(byValue.bag).toMatchObject({ label: 'Bolsa' })
    expect(byValue.sack).toMatchObject({ label: 'Saco' })
    expect(byValue.guacal).toMatchObject({ label: 'Guacal' })
    expect(stockUnitPlural('guacal')).toBe('guacales')
    expect(isPackagedUnit('guacal')).toBe(true)
    expect(stockUnitShort('sack')).toBe('saco')
    expect(stockUnitPlural('sack')).toBe('sacos')
    expect(stockUnitPlural('container')).toBe('contenedores')
    expect(stockUnitPlural('parle')).toBe('parles')
    expect(stockUnitPlural('bag')).toBe('bolsas')
  })

  it('cada unidad tiene valor único y es estable (snake_case)', () => {
    const values = STOCK_UNITS.map((u) => u.value)
    expect(new Set(values).size).toBe(values.length)
    values.forEach((v) => expect(v).toMatch(/^[a-z][a-z_]*$/))
    STOCK_UNITS.forEach((u) => {
      expect(u.label).toBeTruthy()
      expect(u.short).toBeTruthy()
      expect(u.plural).toBeTruthy()
    })
  })

  it('isPackagedUnit distingue unidad independiente de empaquetada', () => {
    expect(isPackagedUnit('unit')).toBe(false)
    expect(isPackagedUnit(null)).toBe(false)
    expect(isPackagedUnit('desconocida')).toBe(false)
    expect(isPackagedUnit('box')).toBe(true)
    expect(isPackagedUnit('sack')).toBe(true)
  })

  it('kg, lb y litro son medidas a granel: decimales, sin «unidades por…»', () => {
    const byValue = Object.fromEntries(STOCK_UNITS.map((u) => [u.value, u]))
    expect(byValue.kg).toMatchObject({ label: 'Kilogramo (kg)', short: 'kg', plural: 'kg' })
    expect(byValue.lb).toMatchObject({ label: 'Libra (lb)', short: 'lb', plural: 'lb' })
    expect(byValue.liter).toMatchObject({ label: 'Litro (L)', short: 'litro', plural: 'litros' })
    for (const v of ['kg', 'lb', 'liter']) {
      expect(normalizeStockUnit(v)).toBe(v)
      expect(isMeasureUnit(v)).toBe(true)
      expect(isPackagedUnit(v)).toBe(false)
      expect(normalizeUnitsPerBox(v, 24)).toBe(null)
    }
    // Las unidades de siempre no cambian.
    for (const v of ['unit', 'box', 'sack', 'guacal', null, 'xyz']) expect(isMeasureUnit(v)).toBe(false)
    expect(isPackagedUnit('box')).toBe(true)
    expect(STOCK_UNITS[0].value).toBe('unit')
    expect(STOCK_UNITS[1].value).toBe('box')
  })

  it('unidades de elaborados: porción, taza, plato, vaso; no entran al selector de Almacén', () => {
    expect(PREPARED_STOCK_UNITS.map((u) => u.value)).toEqual(['portion', 'cup', 'plate', 'glass', 'unit'])
    expect(stockUnitShort('portion')).toBe('porción')
    expect(stockUnitPlural('portion')).toBe('porciones')
    expect(stockUnitPlural('cup')).toBe('tazas')
    expect(stockUnitPlural('plate')).toBe('platos')
    expect(stockUnitPlural('glass')).toBe('vasos')
    expect(normalizeStockUnit('cup')).toBe('cup')
    expect(isPackagedUnit('portion')).toBe(false)
    expect(normalizeUnitsPerBox('portion', 4)).toBe(null)
    expect(STOCK_UNITS.map((u) => u.value)).not.toContain('portion')
    PREPARED_STOCK_UNITS.forEach((u) => expect(u.value).toMatch(/^[a-z][a-z_]*$/))
  })

  it('unitsPerLabel nombra la unidad elegida', () => {
    expect(unitsPerLabel('box')).toBe('Unidades por caja')
    expect(unitsPerLabel('sack')).toBe('Unidades por saco')
    expect(unitsPerLabel('bag')).toBe('Unidades por bolsa')
    expect(unitsPerLabel('parle')).toBe('Unidades por parle')
    expect(unitsPerLabel('container')).toBe('Unidades por contenedor')
    expect(unitsPerLabel('unit')).toBe('Unidades por unidad')
  })

  it('reconoce el error del CHECK de BD cuando la migración no está aplicada', () => {
    expect(isStockUnitCheckError({
      code: '23514',
      message: 'new row for relation "products" violates check constraint "products_stock_unit_check"',
    })).toBe(true)
    expect(isStockUnitCheckError({
      code: '23514',
      message: 'violates check constraint "catalog_order_items_stock_unit_check"',
    })).toBe(true)
    expect(isStockUnitCheckError({ code: '23514', message: 'violates check constraint "otra"' })).toBe(false)
    expect(isStockUnitCheckError(new Error('network'))).toBe(false)
    expect(isStockUnitCheckError(null)).toBe(false)
  })
})
