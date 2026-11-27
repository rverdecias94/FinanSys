import jsPDF from 'jspdf'
import { format } from 'date-fns'
import { buildCompanyLines } from './reportBranding'
import { baseAmountFromTransaction } from './transactionTax'

/**
 * Comprobante PDF simple de un movimiento (folio + desglose de impuesto si aplica).
 * Con tax 0 no muestra líneas de impuesto (igual sensación que un recibo básico).
 */
export async function downloadReceiptPdf({
  transaction,
  company = null,
  taxLabel = 'Impuesto',
  folio = null,
} = {}) {
  if (!transaction) throw new Error('Sin movimiento para el comprobante')

  const doc = new jsPDF()
  const pageWidth = doc.internal.pageSize.getWidth()
  let y = 20

  const { name, lines } = buildCompanyLines(company || {})
  doc.setFontSize(16)
  doc.setFont(undefined, 'bold')
  doc.text(name || 'Gestia', 14, y)
  y += 7
  doc.setFont(undefined, 'normal')
  doc.setFontSize(9)
  doc.setTextColor(110)
  ;(lines || []).forEach((ln) => {
    doc.text(String(ln), 14, y)
    y += 4.5
  })
  doc.setTextColor(0)
  y += 4
  doc.setDrawColor(210)
  doc.line(14, y, pageWidth - 14, y)
  y += 10

  const resolvedFolio = folio || transaction.document_folio || transaction.external_ref || '—'
  doc.setFontSize(14)
  doc.setFont(undefined, 'bold')
  doc.text('Comprobante', 14, y)
  y += 7
  doc.setFontSize(10)
  doc.setFont(undefined, 'normal')
  doc.text(`Folio: ${resolvedFolio}`, 14, y)
  y += 6
  doc.text(`Emitido: ${format(new Date(), 'dd/MM/yyyy HH:mm')}`, 14, y)
  y += 10

  const isIncome = transaction.type === 'income'
  const base = baseAmountFromTransaction(transaction)
  const taxRate = Number(transaction.tax_rate) || 0
  const taxAmount = Number(transaction.tax_amount) || 0
  const total = Number(transaction.amount) || 0
  const currency = transaction.currency || ''

  const rows = [
    ['Tipo', isIncome ? 'Ingreso' : 'Gasto'],
    ['Fecha', transaction.date ? format(new Date(transaction.date), 'dd/MM/yyyy') : '—'],
    ['Categoría', transaction.category || '—'],
    ['Descripción', transaction.description || '—'],
  ]

  if (taxRate > 0 || taxAmount > 0) {
    rows.push([`Base`, `${base.toFixed(2)} ${currency}`])
    rows.push([`${taxLabel} (${taxRate}%)`, `${taxAmount.toFixed(2)} ${currency}`])
    rows.push(['Total', `${total.toFixed(2)} ${currency}`])
  } else {
    rows.push(['Monto', `${total.toFixed(2)} ${currency}`])
  }

  rows.forEach(([label, value]) => {
    doc.setFont(undefined, 'bold')
    doc.text(`${label}:`, 14, y)
    doc.setFont(undefined, 'normal')
    const text = String(value)
    const split = doc.splitTextToSize(text, pageWidth - 60)
    doc.text(split, 50, y)
    y += Math.max(6, split.length * 5)
  })

  y += 8
  doc.setFontSize(8)
  doc.setTextColor(120)
  doc.text('Documento informativo. No es factura electrónica.', 14, y)

  const safeFolio = String(resolvedFolio).replace(/[^\w.-]+/g, '_')
  doc.save(`comprobante_${safeFolio}.pdf`)
}
