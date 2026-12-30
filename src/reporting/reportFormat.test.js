import { describe, it, expect } from 'vitest'
import {
  formatReportMoney,
  formatReportQty,
  formatReportDate,
  formatReportDateTime,
  translateTxStatus,
} from './reportFormat'

describe('reportFormat — regla dura del producto (CLAUDE.md §8)', () => {
  it('pone el código de moneda SIEMPRE al final con punto-miles / coma-decimal', () => {
    expect(formatReportMoney(2000, 'USD')).toBe('2000,00 USD')
    expect(formatReportMoney(2000.5, 'CUP')).toBe('2000,50 CUP')
    expect(formatReportMoney(1234567.5, 'CUP')).toBe('1.234.567,50 CUP')
    expect(formatReportMoney(-25.5, 'USD')).toBe('-25,50 USD')
  })

  it('nunca usa el símbolo ni coloca el código delante', () => {
    const out = formatReportMoney(1000, 'USD')
    expect(out).not.toMatch(/US\$|\$/)
    expect(out.endsWith('USD')).toBe(true)
  })

  it('normaliza el código a mayúsculas y tolera importes no numéricos', () => {
    expect(formatReportMoney(10, 'cup')).toBe('10,00 CUP')
    expect(formatReportMoney('x', 'MLC')).toBe('0,00 MLC')
    expect(formatReportMoney(5)).toBe('5,00')
  })

  it('formatea cantidades hasta 3 decimales sin forzar decimales', () => {
    expect(formatReportQty(2.5)).toBe('2,5')
    expect(formatReportQty(1000)).toBe('1000')
    expect(formatReportQty(0.733)).toBe('0,733')
  })

  it('traduce estados de BD al español', () => {
    expect(translateTxStatus('pending')).toBe('Pendiente')
    expect(translateTxStatus('partial')).toBe('Parcial')
    expect(translateTxStatus('paid')).toBe('Cobrado/Pagado')
    expect(translateTxStatus('')).toBe('Sin estado')
  })

  it('formatea fechas de forma estable (dd/MM/yyyy)', () => {
    expect(formatReportDate('2026-12-29T10:30:00Z')).toMatch(/^\d{2}\/\d{2}\/\d{4}$/)
    expect(formatReportDateTime('2026-12-29T10:30:00Z')).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/)
    expect(formatReportDate(null)).toBe('')
  })
})
