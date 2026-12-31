/**
 * Export rápido (PDF): valida las cadenas del membrete (período + fecha de corte),
 * el pie en todas las páginas («Pág. X de Y» + identificación) y el color de marca
 * del encabezado de tabla. La descarga real no se puede comprobar en el navegador
 * gestionado, así que mockeamos jsPDF y capturamos los text()/headStyles generados.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const textCalls = []
let autoTableOptions = null

const docMock = {
  internal: {
    pageSize: { getWidth: () => 210, getHeight: () => 297 },
    getNumberOfPages: () => 1,
  },
  setFontSize: vi.fn(),
  setFont: vi.fn(),
  setTextColor: vi.fn(),
  setDrawColor: vi.fn(),
  line: vi.fn(),
  addImage: vi.fn(),
  setPage: vi.fn(),
  text: vi.fn((str, x, y, opts) => textCalls.push({ str, x, y, opts })),
  save: vi.fn(),
}

// `new jsPDF()`: una función normal que devuelve el mock (una arrow no es constructor).
vi.mock('jspdf', () => ({ default: vi.fn(function () { return docMock }) }))
vi.mock('jspdf-autotable', () => ({
  default: vi.fn((_doc, options) => { autoTableOptions = options }),
}))
vi.mock('file-saver', () => ({ saveAs: vi.fn() }))

const strings = () => textCalls.map((c) => c.str)

describe('exportToPDF — membrete, pie y color de marca', () => {
  beforeEach(() => {
    textCalls.length = 0
    autoTableOptions = null
    vi.clearAllMocks()
  })

  it('dibuja período y fecha de corte en el encabezado cuando vienen en options', async () => {
    const { exportToPDF } = await import('./exportUtils')
    await exportToPDF(
      'Reporte de Finanzas', ['A'], [['1']], 'finanzas',
      { period: 'Noviembre 2026', cutoff: '2026-11-30T23:59:59.000Z' },
    )
    expect(strings()).toContain('Período: Noviembre 2026')
    expect(strings()).toContain('Fecha de corte: 30/11/2026')
    expect(strings().some((s) => s.startsWith('Generado el: '))).toBe(true)
  })

  it('omite período/corte si no se pasan', async () => {
    const { exportToPDF } = await import('./exportUtils')
    await exportToPDF('Posición', ['A'], [['1']], 'pos')
    expect(strings().some((s) => s.startsWith('Período:'))).toBe(false)
    expect(strings().some((s) => s.startsWith('Fecha de corte:'))).toBe(false)
  })

  it('pie en todas las páginas con «Pág. X de Y» e identificación del negocio', async () => {
    const { exportToPDF } = await import('./exportUtils')
    await exportToPDF(
      'Reporte de Finanzas', ['A'], [['1']], 'finanzas',
      { company: { tradeName: 'Mi Negocio' }, period: '2026' },
    )
    expect(strings()).toContain('Pág. 1 de 1')
    expect(strings().some((s) => s.includes('Mi Negocio'))).toBe(true)
  })

  it('encabezado de tabla en verde de marca (#396941) con texto blanco', async () => {
    const { exportToPDF } = await import('./exportUtils')
    await exportToPDF('X', ['A'], [['1']], 'x')
    expect(autoTableOptions.headStyles.fillColor).toEqual([57, 105, 65])
    expect(autoTableOptions.headStyles.textColor).toBe(255)
  })
})
