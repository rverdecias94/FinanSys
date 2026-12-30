import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import * as XLSX from 'xlsx'
import { saveAs } from 'file-saver'
import { formatReportDate, formatReportDateTime } from '@/reporting/reportFormat'
import { loadLogoAsPng, buildCompanyLines } from './reportBranding'

/**
 * Export data to PDF
 * @param {string} title - Report title
 * @param {Array<string>} headers - Table headers
 * @param {Array<Array>} data - Table rows
 * @param {string} filename - Output filename (without extension)
 * @param {Object} [options]
 * @param {Object} [options.company] - Perfil del negocio (tradeName, legalName, taxId, phone, email, logoUrl)
 * @param {boolean} [options.branding] - Si true, dibuja el membrete con logo + datos del negocio (premium)
 * @param {boolean} [options.watermark] - Si true, dibuja la marca de agua del plan free
 * @param {string} [options.period] - Período del informe (p. ej. «Noviembre 2026» o «A hoy»)
 * @param {string|number|Date} [options.cutoff] - Fecha de corte de los datos (se formatea dd/MM/yyyy)
 */
export const exportToPDF = async (title, headers, data, filename, options = {}) => {
  const { company = null, branding = false, watermark = false, period = '', cutoff = null } = options
  const doc = new jsPDF()
  const pageWidth = doc.internal.pageSize.getWidth()
  let cursorY = 22

  // Membrete del negocio (premium / custom_branding): logo + identificación
  if (branding && company) {
    const { name, lines } = buildCompanyLines(company)
    let textX = 14
    if (company.logoUrl) {
      const logo = await loadLogoAsPng(company.logoUrl)
      if (logo) {
        const logoH = 18
        const logoW = Math.min(42, (logo.width / logo.height) * logoH)
        try { doc.addImage(logo.dataUrl, 'PNG', 14, 12, logoW, logoH) } catch { /* logo no embebible: se omite */ }
        textX = 14 + logoW + 6
      }
    }
    doc.setFontSize(15); doc.setFont(undefined, 'bold')
    if (name) doc.text(name, textX, 19)
    doc.setFont(undefined, 'normal'); doc.setFontSize(9); doc.setTextColor(110)
    lines.forEach((ln, i) => doc.text(ln, textX, 25 + i * 5))
    doc.setTextColor(0)
    cursorY = Math.max(34, 25 + lines.length * 5) + 6
    doc.setDrawColor(210); doc.line(14, cursorY - 5, pageWidth - 14, cursorY - 5)
  }

  // Título + metadatos (emisión, período, fecha de corte): el PDF rápido debe dar el mismo
  // contexto que el informe Word, no quedarse en «título + Generado el».
  doc.setFontSize(16); doc.setFont(undefined, 'bold')
  doc.text(title, 14, cursorY)
  doc.setFont(undefined, 'normal'); doc.setFontSize(10); doc.setTextColor(110)
  let metaY = cursorY + 6
  doc.text(`Generado el: ${formatReportDateTime(new Date())}`, 14, metaY)
  if (period) { metaY += 5; doc.text(`Período: ${period}`, 14, metaY) }
  const cutoffText = cutoff ? formatReportDate(cutoff) : ''
  if (cutoffText) { metaY += 5; doc.text(`Fecha de corte: ${cutoffText}`, 14, metaY) }
  doc.setTextColor(0)

  // Table
  autoTable(doc, {
    head: [headers],
    body: data,
    startY: metaY + 6,
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 2 },
    // Verde primario de la marca (#396941) con texto blanco: contraste AA y coherente con GESTIA.
    headStyles: { fillColor: [57, 105, 65], textColor: 255 },
    // Deja sitio al pie (identificación + numeración) en la parte baja de la página.
    margin: { bottom: 20 }
  })

  // Marca de agua (plan free / watermark): texto diagonal gris claro sobre cada página
  if (watermark) {
    const pageCount = doc.internal.getNumberOfPages()
    const pageHeight = doc.internal.pageSize.getHeight()
    for (let p = 1; p <= pageCount; p++) {
      doc.setPage(p)
      doc.setTextColor(224)
      doc.setFontSize(38)
      doc.text('GESTIA · PLAN GRATUITO', pageWidth / 2, pageHeight / 2, { align: 'center', angle: 45 })
    }
    doc.setTextColor(0)
  }

  // Pie en TODAS las páginas: identificación del negocio/informe + «Pág. X de Y».
  const footerName = company ? (company.tradeName || company.legalName || '') : ''
  const footerLeft = [footerName, title].filter(Boolean).join(' · ')
  const pageCount = doc.internal.getNumberOfPages()
  const pageHeight = doc.internal.pageSize.getHeight()
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p)
    doc.setFont(undefined, 'normal'); doc.setFontSize(8); doc.setTextColor(140)
    doc.text(footerLeft || 'GESTIA', 14, pageHeight - 8)
    doc.text(`Pág. ${p} de ${pageCount}`, pageWidth - 14, pageHeight - 8, { align: 'right' })
  }
  doc.setTextColor(0)

  doc.save(`${filename}.pdf`)
}

// Caracteres con los que una celda podría interpretarse como fórmula al abrir
// el archivo en Excel/Sheets (CSV/Excel formula injection): = + - @ tab CR.
const FORMULA_PREFIX = /^[=+\-@\t\r]/

/**
 * Neutraliza la inyección de fórmulas en celdas de texto. Antepone una comilla
 * simple a los valores de texto que empiezan con un carácter peligroso, salvo
 * que el valor sea un número legítimo (p. ej. un importe negativo "-25.50"),
 * que se deja intacto para no romper los montos.
 */
export const sanitizeCellValue = (value) => {
  if (typeof value !== 'string' || value.length === 0) return value
  if (value.trim() !== '' && !Number.isNaN(Number(value))) return value
  return FORMULA_PREFIX.test(value) ? `'${value}` : value
}

const sanitizeRow = (row) => {
  if (!row || typeof row !== 'object') return row
  return Object.fromEntries(
    Object.entries(row).map(([key, val]) => [key, sanitizeCellValue(val)])
  )
}

/**
 * Export data to Excel
 * @param {string} sheetName - Name of the worksheet
 * @param {Array<Object>} data - Array of objects to export
 * @param {string} filename - Output filename (without extension)
 */
export const exportToExcel = (sheetName, data, filename) => {
  const safeData = Array.isArray(data) ? data.map(sanitizeRow) : data
  const ws = XLSX.utils.json_to_sheet(safeData)
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, sheetName)
  const excelBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' })
  const dataBlob = new Blob([excelBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;charset=UTF-8' })
  saveAs(dataBlob, `${filename}.xlsx`)
}
