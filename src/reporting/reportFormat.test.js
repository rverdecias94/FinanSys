import { describe, it, expect } from 'vitest'
import {
  formatReportMoney,
  formatReportQty,
  formatReportCost,
  formatReportPercent,
  formatReportRatio,
  formatReportDate,
  formatReportDateTime,
  translateTxStatus,
} from './reportFormat'

describe('reportFormat — regla dura del producto (CLAUDE.md §8)', () => {
  it('pone el código de moneda SIEMPRE al final con punto-miles / coma-decimal', () => {
    expect(formatReportMoney(2000, 'USD')).toBe('2.000,00 USD')
    expect(formatReportMoney(2000.5, 'CUP')).toBe('2.000,50 CUP')
    expect(formatReportMoney(1234567.5, 'CUP')).toBe('1.234.567,50 CUP')
    expect(formatReportMoney(-25.5, 'USD')).toBe('-25,50 USD')
  })

  it('agrupa los miles también en números de 4 cifras (coherencia en el documento)', () => {
    expect(formatReportMoney(2705, 'USD')).toBe('2.705,00 USD')
    expect(formatReportQty(1000)).toBe('1.000')
  })

  it('formatea costo unitario con 2–4 decimales, nunca el float crudo de la BD', () => {
    expect(formatReportCost(307.6923076923077)).toBe('307,6923')
    expect(formatReportCost(958.125)).toBe('958,125')
    expect(formatReportCost(550)).toBe('550,00')
    expect(formatReportCost(0.35)).toBe('0,35')
  })

  it('porcentajes y ratios con coma decimal (no punto), como el dinero', () => {
    expect(formatReportPercent(14.8)).toBe('14,8%')
    expect(formatReportPercent(83.1)).toBe('83,1%')
    expect(formatReportPercent(59, 0)).toBe('59%')
    expect(formatReportRatio(1.17)).toBe('1,17x')
    expect(formatReportRatio(5.91)).toBe('5,91x')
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
    expect(formatReportQty(1000)).toBe('1.000')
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
