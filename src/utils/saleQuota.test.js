import { describe, it, expect } from 'vitest'
import {
  sellableQty,
  parseSaleQuota,
  normalizeSaleQuota,
  saleQuotaStatus,
} from './saleQuota'

describe('sellableQty — lo que ven Mostrador y web', () => {
  it('sin cupo (null/undefined) ofrece todo el stock (retrocompatible)', () => {
    expect(sellableQty(20, null)).toBe(20)
    expect(sellableQty(20, undefined)).toBe(20)
    expect(sellableQty(20, '')).toBe(20)
  })

  it('con cupo ofrece el menor entre cupo y stock', () => {
    expect(sellableQty(20, 8)).toBe(8)
    expect(sellableQty(5, 8)).toBe(5) // nunca más que el stock físico
  })

  it('cupo 0 = nada para clientes', () => {
    expect(sellableQty(20, 0)).toBe(0)
  })

  it('stock vacío o negativo no produce negativos', () => {
    expect(sellableQty(0, 8)).toBe(0)
    expect(sellableQty(-3, null)).toBe(0)
    expect(sellableQty(null, 8)).toBe(0)
  })

  it('acepta números como texto (filas de PostgREST)', () => {
    expect(sellableQty('20', '8')).toBe(8)
  })
})

describe('parseSaleQuota — validación del campo', () => {
  it('vacío = sin cupo, sin error', () => {
    expect(parseSaleQuota('', 20)).toEqual({ value: null, error: null, warning: null })
    expect(parseSaleQuota('   ', 20)).toEqual({ value: null, error: null, warning: null })
    expect(parseSaleQuota(null, 20)).toEqual({ value: null, error: null, warning: null })
  })

  it('acepta enteros y decimales ≥ 0', () => {
    expect(parseSaleQuota('8', 20).value).toBe(8)
    expect(parseSaleQuota('2.5', 20).value).toBe(2.5)
    expect(parseSaleQuota('0', 20).value).toBe(0)
    expect(parseSaleQuota('0', 20).error).toBeNull()
  })

  it('rechaza negativos y texto', () => {
    expect(parseSaleQuota('-1', 20).error).toMatch(/0 o más/i)
    expect(parseSaleQuota('abc', 20).error).toBeTruthy()
    expect(parseSaleQuota('abc', 20).value).toBeNull()
  })

  it('rechaza más de 3 decimales y valores absurdos', () => {
    expect(parseSaleQuota('1.2345', 20).error).toBeTruthy()
    expect(parseSaleQuota('1000000', 20).error).toBeTruthy()
  })

  it('un cupo mayor al stock es aviso (no error): se ofrece solo lo que haya', () => {
    const r = parseSaleQuota('30', 20)
    expect(r.error).toBeNull()
    expect(r.value).toBe(30)
    expect(r.warning).toMatch(/stock/i)
  })

  it('sin stock conocido (producto nuevo en 0) no avisa', () => {
    expect(parseSaleQuota('30', 0).warning).toBeNull()
    expect(parseSaleQuota('30', '').warning).toBeNull()
  })
})

describe('normalizeSaleQuota — payload', () => {
  it('uso interno (no se vende) guarda null aunque haya valor', () => {
    expect(normalizeSaleQuota(false, '8')).toBeNull()
  })
  it('se vende + vacío = null; con valor = número', () => {
    expect(normalizeSaleQuota(true, '')).toBeNull()
    expect(normalizeSaleQuota(true, null)).toBeNull()
    expect(normalizeSaleQuota(true, '8')).toBe(8)
    expect(normalizeSaleQuota(true, 8)).toBe(8)
    expect(normalizeSaleQuota(true, 0)).toBe(0)
  })
  it('valor inválido cae a null (la validación lo bloquea antes)', () => {
    expect(normalizeSaleQuota(true, 'x')).toBeNull()
    expect(normalizeSaleQuota(true, -2)).toBeNull()
  })
})

describe('saleQuotaStatus — indicador en Almacén', () => {
  it('uso interno → none', () => {
    expect(saleQuotaStatus({ is_for_sale: false, stock: 5, sale_quota: 3 }).kind).toBe('none')
  })
  it('sin cupo definido → unset (sugerir definirlo)', () => {
    expect(saleQuotaStatus({ is_for_sale: true, stock: 5, sale_quota: null }).kind).toBe('unset')
  })
  it('cupo con existencias → ok, con lo que ve el cliente', () => {
    expect(saleQuotaStatus({ is_for_sale: true, stock: 20, sale_quota: 8 })).toMatchObject({
      kind: 'ok', quota: 8, offered: 8,
    })
  })
  it('cupo mayor al stock → limited_by_stock, ofrece el stock', () => {
    expect(saleQuotaStatus({ is_for_sale: true, stock: 5, sale_quota: 8 })).toMatchObject({
      kind: 'limited_by_stock', quota: 8, offered: 5,
    })
  })
  it('cupo 0 con stock → exhausted', () => {
    expect(saleQuotaStatus({ is_for_sale: true, stock: 5, sale_quota: 0 })).toMatchObject({
      kind: 'exhausted', offered: 0,
    })
  })
  it('sin stock → exhausted (agotado total)', () => {
    expect(saleQuotaStatus({ is_for_sale: true, stock: 0, sale_quota: 8 }).kind).toBe('exhausted')
  })
})
