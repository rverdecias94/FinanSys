import { describe, it, expect } from 'vitest'
import { barcodeFormatFor, expandLabels, labelPosition, LABEL_SHEET, MAX_LABELS_PER_PRODUCT } from './barcodeLabels'

describe('etiquetas de código de barras', () => {
  it('elige EAN-13 solo si el dígito de control es válido', () => {
    expect(barcodeFormatFor('4006381333931')).toBe('EAN13')
    expect(barcodeFormatFor('4006381333932')).toBe('CODE128')
    expect(barcodeFormatFor('PRD-1234')).toBe('CODE128')
  })

  it('repite cada etiqueta por sus copias y omite productos sin código', () => {
    const out = expandLabels([
      { name: 'A', barcode: '111', copies: 3 },
      { name: 'B', barcode: '' },
      { name: 'C', barcode: ' 222 ' },
    ])
    expect(out.map((l) => l.name)).toEqual(['A', 'A', 'A', 'C'])
    expect(out[3].barcode).toBe('222')
  })

  it('limita y sanea las copias', () => {
    expect(expandLabels([{ barcode: 'x', copies: 0 }])).toHaveLength(1)
    expect(expandLabels([{ barcode: 'x', copies: 'abc' }])).toHaveLength(1)
    expect(expandLabels([{ barcode: 'x', copies: 99999 }])).toHaveLength(MAX_LABELS_PER_PRODUCT)
    expect(expandLabels([{ barcode: 'x' }], 4)).toHaveLength(4)
  })

  it('coloca 36 etiquetas por hoja dentro del A4 y pasa a la página siguiente', () => {
    const per = LABEL_SHEET.cols * LABEL_SHEET.rows
    expect(per).toBe(36)
    const first = labelPosition(0)
    const last = labelPosition(per - 1)
    expect(first).toEqual({ page: 0, x: LABEL_SHEET.marginX, y: LABEL_SHEET.marginY })
    expect(last.x + LABEL_SHEET.labelW).toBeLessThanOrEqual(LABEL_SHEET.pageW)
    expect(last.y + LABEL_SHEET.labelH).toBeLessThanOrEqual(LABEL_SHEET.pageH)
    expect(labelPosition(per).page).toBe(1)
    expect(labelPosition(per)).toMatchObject({ x: first.x, y: first.y })
  })
})
