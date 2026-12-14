import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { format } from 'date-fns'
import { buildCompanyLines, loadLogoAsPng } from './reportBranding'
import { buildReceptionReport, canDownloadReceptionReport } from './warehouseDocs'

const fmtQty = (n) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000))
const fmtMoney = (n) => (n === null || n === undefined ? '' : Number(n).toFixed(2))

function fmtDate(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : format(d, 'dd/MM/yyyy')
}

function diffText(row) {
  if (row.kind === null) return ''
  if (row.kind === 'ok') return '0'
  const sign = row.diff > 0 ? '+' : ''
  return `${sign}${fmtQty(row.diff)} ${row.kind === 'shortage' ? '(falta)' : '(sobra)'}`
}

/** Columnas del detalle: «Según documento» y «Diferencia» solo si hay datos; costos solo si hay. */
export function receptionReportColumns(report) {
  const cols = [
    { head: '#', get: (r) => String(r.n), align: 'center', width: 8 },
    { head: 'Código', get: (r) => r.code, width: 22 },
    {
      head: 'Descripción',
      get: (r) => (r.remarks ? `${r.name}\n${r.remarks}` : r.name),
    },
    { head: 'U/M', get: (r) => r.unit, width: 16 },
  ]
  if (report.hasDocumented) {
    cols.push({
      head: 'Según doc.',
      get: (r) => (r.documented === null ? '' : fmtQty(r.documented)),
      align: 'right',
      width: 20,
    })
  }
  cols.push({
    head: 'Recibido',
    get: (r) => (r.presentation ? `${fmtQty(r.received)}\n(${r.presentation})` : fmtQty(r.received)),
    align: 'right',
    width: 24,
  })
  if (report.hasDocumented) {
    cols.push({ head: 'Diferencia', get: diffText, align: 'right', width: 24 })
  }
  if (report.hasCost) {
    cols.push({ head: 'Costo', get: (r) => fmtMoney(r.unitCost), align: 'right', width: 18 })
    cols.push({ head: 'Importe', get: (r) => fmtMoney(r.amount), align: 'right', width: 22 })
  }
  return cols
}

/**
 * Informe de Recepción (IR) en PDF a partir de un comprobante de recepción.
 * Sin impuestos (tasa 0 en Cuba). Lo recibido manda; la cantidad del documento
 * del proveedor y la diferencia aparecen solo si se registraron.
 */
export async function downloadReceptionReportPdf({ document: wdoc, company = null } = {}) {
  if (!canDownloadReceptionReport(wdoc)) {
    throw new Error('El Informe de Recepción solo existe para recepciones registradas')
  }
  const report = buildReceptionReport(wdoc)
  const doc = new jsPDF()
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight?.() ?? 297
  let y = 18

  // Membrete (nombre + datos del negocio, logo si carga)
  const { name, lines } = buildCompanyLines(company || {})
  let textX = 14
  if (company?.logoUrl) {
    const logo = await loadLogoAsPng(company.logoUrl)
    if (logo) {
      const logoH = 16
      const logoW = Math.min(40, (logo.width / logo.height) * logoH)
      try { doc.addImage(logo.dataUrl, 'PNG', 14, 10, logoW, logoH); textX = 14 + logoW + 6 } catch { /* sin logo */ }
    }
  }
  doc.setFontSize(15)
  doc.setFont(undefined, 'bold')
  doc.text(name || 'Gestia', textX, y)
  y += 6
  doc.setFont(undefined, 'normal')
  doc.setFontSize(9)
  doc.setTextColor(110)
  ;(lines || []).forEach((ln) => {
    doc.text(String(ln), textX, y)
    y += 4.5
  })
  doc.setTextColor(0)
  y = Math.max(y, 30) + 2
  doc.setDrawColor(210)
  doc.line(14, y, pageWidth - 14, y)
  y += 9

  // Título
  doc.setFontSize(15)
  doc.setFont(undefined, 'bold')
  doc.text('INFORME DE RECEPCIÓN', 14, y)
  doc.setFontSize(10)
  doc.text(`No. ${report.folio}`, pageWidth - 14, y, { align: 'right' })
  y += 8

  // Datos generales
  const info = [
    ['Fecha de recepción', fmtDate(report.date)],
    ['Proveedor / origen', report.supplier || '—'],
    [report.supplierDoc.label, report.supplierDoc.ref || '—'],
  ]
  if (report.carrier) info.push(['Transportista', report.carrier])
  doc.setFontSize(10)
  info.forEach(([label, value]) => {
    doc.setFont(undefined, 'bold')
    doc.text(`${label}:`, 14, y)
    doc.setFont(undefined, 'normal')
    const split = doc.splitTextToSize(String(value), pageWidth - 70)
    doc.text(split, 56, y)
    y += Math.max(6, split.length * 5)
  })
  y += 2

  // Detalle
  const cols = receptionReportColumns(report)
  const columnStyles = {}
  cols.forEach((c, i) => {
    columnStyles[i] = {
      ...(c.width ? { cellWidth: c.width } : {}),
      halign: c.align || 'left',
    }
  })
  autoTable(doc, {
    head: [cols.map((c) => c.head)],
    body: report.rows.map((r) => cols.map((c) => c.get(r))),
    startY: y,
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [60, 60, 60], textColor: 255 },
    columnStyles,
  })
  y = (doc.lastAutoTable?.finalY ?? y + 20) + 6

  // Totales
  doc.setFontSize(9)
  doc.setFont(undefined, 'bold')
  const totalsParts = [`Total recibido: ${fmtQty(report.totals.received)}`]
  if (report.hasCost) {
    totalsParts.push(`Importe total: ${fmtMoney(report.totals.amount)}${report.currency ? ` ${report.currency}` : ''}`)
  }
  doc.text(totalsParts.join('     '), 14, y)
  y += 6
  doc.setFont(undefined, 'normal')

  if (report.hasDifferences) {
    const msg = `Hay ${report.totals.shortages} faltante(s) y ${report.totals.overages} sobrante(s) respecto al documento del proveedor: corresponde reclamarlos.`
    const split = doc.splitTextToSize(msg, pageWidth - 28)
    doc.text(split, 14, y)
    y += split.length * 4.5 + 2
  }

  if (report.notes) {
    doc.setFont(undefined, 'bold')
    doc.text('Observaciones:', 14, y)
    y += 4.5
    doc.setFont(undefined, 'normal')
    const split = doc.splitTextToSize(report.notes, pageWidth - 28)
    doc.text(split, 14, y)
    y += split.length * 4.5 + 2
  }

  // Firmas (quien entrega / quien recibe)
  if (y > pageHeight - 60) {
    doc.addPage()
    y = 24
  }
  y += 14
  const half = (pageWidth - 28) / 2
  const signature = (x, title, who) => {
    doc.setDrawColor(120)
    doc.line(x, y, x + half - 10, y)
    doc.setFont(undefined, 'bold')
    doc.setFontSize(9)
    doc.text(title, x, y + 5)
    doc.setFont(undefined, 'normal')
    doc.text(who || 'Nombre y firma', x, y + 10)
  }
  signature(14, 'Entrega (proveedor / transportista)', report.deliveredBy || report.carrier)
  signature(14 + half, 'Recibe (jefe de almacén)', report.receivedBy)

  // Pie
  doc.setFontSize(7.5)
  doc.setTextColor(120)
  doc.text(
    'Original: Contabilidad · Copia: Almacén. Generado en Gestia el '
      + `${format(new Date(), 'dd/MM/yyyy HH:mm')}. Formato de referencia: confirme con su contador si su entidad exige el modelo oficial.`,
    14,
    pageHeight - 10,
    { maxWidth: pageWidth - 28 },
  )

  const safe = String(report.folio || 'recepcion').replace(/[^\w.-]+/g, '_')
  doc.save(`IR_${safe}.pdf`)
  return `IR_${safe}.pdf`
}
