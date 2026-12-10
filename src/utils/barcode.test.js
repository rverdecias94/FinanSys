import { describe, it, expect } from 'vitest'
import {
  ean13CheckDigit, isValidEan13, buildInternalEan13, internalSeq, isInternalBarcode, barcodeWarning,
} from './barcode'

describe('EAN-13', () => {
  it('calcula el dígito de control (ejemplo oficial 4006381333931)', () => {
    expect(ean13CheckDigit('400638133393')).toBe(1)
    expect(isValidEan13('4006381333931')).toBe(true)
    expect(isValidEan13('4006381333932')).toBe(false)
    expect(isValidEan13('123')).toBe(false)
  })

  it('genera códigos internos válidos con prefijo 20 y consecutivo', () => {
    const a = buildInternalEan13(1)
    const b = buildInternalEan13(2)
    expect(a).toMatch(/^20\d{11}$/)
    expect(a).toHaveLength(13)
    expect(isValidEan13(a)).toBe(true)
    expect(isValidEan13(b)).toBe(true)
    expect(a).not.toBe(b)
    expect(internalSeq(a)).toBe(1)
    expect(internalSeq(b)).toBe(2)
    expect(isInternalBarcode(a)).toBe(true)
  })

  it('no confunde un código comercial con uno interno', () => {
    expect(isInternalBarcode('4006381333931')).toBe(false)
    expect(internalSeq('4006381333931')).toBe(0)
    expect(internalSeq('2000000000010')).toBe(0) // dígito de control inválido
  })

  it('rechaza consecutivos fuera de rango', () => {
    expect(buildInternalEan13(0)).toBeNull()
    expect(buildInternalEan13('x')).toBeNull()
    expect(buildInternalEan13(1e10)).toBeNull()
  })

  it('avisa solo de un EAN-13 con control incorrecto', () => {
    expect(barcodeWarning('4006381333932')).toMatch(/control/)
    expect(barcodeWarning('4006381333931')).toBeNull()
    expect(barcodeWarning('ABC-123')).toBeNull()
    expect(barcodeWarning('')).toBeNull()
  })
})
