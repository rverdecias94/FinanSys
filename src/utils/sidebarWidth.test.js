import { describe, it, expect } from 'vitest'
import { clampSidebarPct, pctFromPointer, sidebarColumnWidth } from './sidebarWidth'

describe('sidebarWidth', () => {
  it('limita entre 20 y 30', () => {
    expect(clampSidebarPct(5)).toBe(20)
    expect(clampSidebarPct(45)).toBe(30)
    expect(clampSidebarPct(25.04)).toBe(25)
    expect(clampSidebarPct('abc')).toBe(20)
  })
  it('convierte la posición del puntero en porcentaje', () => {
    expect(pctFromPointer(480, 1920)).toBe(25)
    expect(pctFromPointer(100, 1920)).toBe(20)
    expect(pctFromPointer(1500, 1920)).toBe(30)
  })
  it('mantiene un mínimo de 240 px', () => {
    expect(sidebarColumnWidth(22)).toBe('max(240px, min(22vw, calc(100vw - 880px)))')
  })
})
