import { isValidEan13 } from '@/utils/barcode'
import { formatCatalogPrice } from '@/utils/publicCatalog'

// Hoja A4 de etiquetas autoadhesivas/recortables: 4 columnas × 9 filas = 36 por hoja.
export const LABEL_SHEET = {
  pageW: 210, pageH: 297, marginX: 6, marginY: 8, labelW: 48, labelH: 29, gap: 2, cols: 4, rows: 9,
}

export const MAX_LABELS_PER_PRODUCT = 200

// Un EAN-13 válido se dibuja como EAN-13; cualquier otro código (SKU, EAN de otro tipo) como Code 128.
export const barcodeFormatFor = (code) => (isValidEan13(code) ? 'EAN13' : 'CODE128')

// Expande [{...producto, copies}] en la lista plana de etiquetas; omite productos sin código.
export function expandLabels(items, defaultCopies = 1) {
  const out = []
  for (const it of items || []) {
    const code = String(it?.barcode ?? '').trim()
    if (!code) continue
    const copies = Math.min(MAX_LABELS_PER_PRODUCT, Math.max(1, Math.floor(Number(it.copies ?? defaultCopies)) || 1))
    for (let i = 0; i < copies; i++) out.push({ ...it, barcode: code })
  }
  return out
}

// Posición (mm) de la etiqueta n (0-based): { page, x, y }.
export function labelPosition(n, sheet = LABEL_SHEET) {
  const perPage = sheet.cols * sheet.rows
  const page = Math.floor(n / perPage)
  const i = n % perPage
  const col = i % sheet.cols
  const row = Math.floor(i / sheet.cols)
  return {
    page,
    x: sheet.marginX + col * (sheet.labelW + sheet.gap),
    y: sheet.marginY + row * (sheet.labelH + sheet.gap),
  }
}

async function barcodePng(JsBarcode, code) {
  const canvas = document.createElement('canvas')
  JsBarcode(canvas, code, {
    format: barcodeFormatFor(code),
    width: 3,
    height: 70,
    displayValue: true,
    fontSize: 22,
    textMargin: 4,
    margin: 8,
    background: '#ffffff',
  })
  return { url: canvas.toDataURL('image/png'), w: canvas.width, h: canvas.height }
}

// PDF con una etiqueta por cada unidad pedida: nombre, código de barras y precio.
export async function downloadBarcodeLabelsPdf(items, { filename = 'etiquetas-codigo-de-barras' } = {}) {
  const labels = expandLabels(items)
  if (labels.length === 0) throw new Error('Ningún producto seleccionado tiene código de barras')

  const [{ default: jsPDF }, { default: JsBarcode }] = await Promise.all([
    import('jspdf'),
    import('jsbarcode'),
  ])
  const sheet = LABEL_SHEET
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const cache = new Map()
  let lastPage = 0

  for (let n = 0; n < labels.length; n++) {
    const l = labels[n]
    const { page, x, y } = labelPosition(n, sheet)
    if (page !== lastPage) { doc.addPage(); lastPage = page }

    doc.setDrawColor(200)
    doc.setLineWidth(0.1)
    doc.rect(x, y, sheet.labelW, sheet.labelH)

    doc.setTextColor(0)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(7)
    const nameLines = doc.splitTextToSize(String(l.name || ''), sheet.labelW - 4).slice(0, 2)
    doc.text(nameLines, x + sheet.labelW / 2, y + 3.4, { align: 'center' })

    if (!cache.has(l.barcode)) cache.set(l.barcode, await barcodePng(JsBarcode, l.barcode))
    const img = cache.get(l.barcode)
    const maxW = sheet.labelW - 4
    const maxH = 14.5
    const ratio = Math.min(maxW / img.w, maxH / img.h)
    const w = img.w * ratio
    const h = img.h * ratio
    doc.addImage(img.url, 'PNG', x + (sheet.labelW - w) / 2, y + 7.2, w, h)

    if (l.unit_price != null && l.unit_price !== '' && Number(l.unit_price) > 0) {
      doc.setFontSize(9)
      doc.text(formatCatalogPrice(Number(l.unit_price), l.currency || 'CUP'), x + sheet.labelW / 2, y + sheet.labelH - 1.8, { align: 'center' })
    }
  }

  doc.save(`${filename}.pdf`)
  return labels.length
}
