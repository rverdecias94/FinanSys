// Comprobante del POS de mostrador (Fase 3): modelo, texto para WhatsApp y PDF tipo ticket.
import { format } from 'date-fns'
import { formatCatalogPrice } from '@/utils/publicCatalog'
import { formatLineQty } from '@/utils/posTicket'

// Modelo del comprobante a partir de lo cobrado (la respuesta de la RPC + el ticket).
// `paid` = { [moneda]: { received, change } }.
export function buildReceipt({
  folio, lines, totals, paid, method, label, customer, note, businessName, storeWhatsapp = '', date = new Date(), cross = null,
  pending = false, payments = null, changeGiven = null, loyalty = null,
}) {
  return {
    folio,
    // Fidelización (Élite): { groupName, pct, discount: [{currency, amount}] } o null.
    loyalty: loyalty && Number(loyalty.pct) > 0
      ? { groupName: loyalty.groupName || '', pct: Number(loyalty.pct), discount: Array.isArray(loyalty.discount) ? loyalty.discount : [] }
      : null,
    // Cobrado sin conexión: sin folio ni confirmación del servidor hasta que se sincronice.
    pending: Boolean(pending),
    date,
    businessName: businessName || 'Gestia',
    storeWhatsapp: storeWhatsapp || '',
    lines: lines.map((l) => ({
      name: l.name,
      quantity: l.quantity,
      stock_unit: l.stock_unit,
      unit_price: l.unit_price,
      currency: l.currency,
      amount: l.amount,
    })),
    totals: totals.map(({ currency, amount }) => ({
      currency,
      amount,
      received: paid?.[currency]?.received ?? null,
      change: paid?.[currency]?.change ?? 0,
    })),
    method: method === 'other' ? 'other' : 'cash',
    label: label?.trim() || '',
    customerName: customer?.name || '',
    note: note?.trim() || '',
    // Cobro en otra moneda: { payCurrency, tendered, rate, totalCup, changeCup } (vuelto siempre en CUP).
    cross: cross && cross.payCurrency ? cross : null,
    // Cobros múltiples (F3a): [{ method:'cash'|'transfer', currency, amount }] y vuelto { currency, amount }.
    payments: Array.isArray(payments) && payments.length ? payments : null,
    changeGiven: changeGiven && Number(changeGiven.amount) > 0 ? changeGiven : null,
  }
}

const payLabel = (p) => `${p.method === 'transfer' ? 'Transferencia' : 'Efectivo'} ${p.currency}`

// Folio a mostrar: el real, o «PENDIENTE» si la venta aún no se confirmó en el servidor.
export const receiptFolio = (r) => r.folio || (r.pending ? 'PENDIENTE' : '—')

// Número corto y memorable para la UI: «R-000008» → «#8». El folio oficial se conserva aparte.
export function folioShortNumber(folio) {
  const m = String(folio ?? '').match(/(\d+)\s*$/)
  return m ? `#${Number(m[1])}` : ''
}

const PENDING_NOTE = 'Pendiente de sincronizar: el folio y el stock se confirman al reconectar.'

const methodText = (r) => (r.payments ? 'Varios cobros' : r.method === 'other' ? (r.label || 'Otro método') : 'Efectivo')

// Texto plano del comprobante (WhatsApp).
export function receiptText(r) {
  const out = [
    `*${r.businessName}*`,
    `Ticket ${receiptFolio(r)} · ${format(r.date, 'dd/MM/yyyy HH:mm')}`,
  ]
  if (r.pending) out.push(`⚠ ${PENDING_NOTE}`)
  if (r.customerName) out.push(`Cliente: ${r.customerName}`)
  if (r.loyalty) {
    out.push(`${r.loyalty.groupName ? `Cliente ${r.loyalty.groupName}` : 'Cliente'} (−${r.loyalty.pct} %)`)
    if (r.loyalty.discount.length) {
      out.push(`Descuento: ${r.loyalty.discount.map((d) => formatCatalogPrice(d.amount, d.currency)).join(' · ')}`)
    }
  }
  out.push('')
  for (const l of r.lines) {
    out.push(`${formatLineQty(l)} × ${l.name} — ${formatCatalogPrice(l.amount, l.currency)}`)
  }
  out.push('')
  for (const t of r.totals) {
    out.push(`*Total ${t.currency}: ${formatCatalogPrice(t.amount, t.currency)}*`)
    if (!r.cross && r.method === 'cash' && t.received != null && t.received > t.amount) {
      out.push(`Recibido: ${formatCatalogPrice(t.received, t.currency)} · Cambio: ${formatCatalogPrice(t.change, t.currency)}`)
    }
  }
  if (r.cross) {
    out.push(`Total en CUP: ${formatCatalogPrice(r.cross.totalCup, 'CUP')}`)
    out.push(`Pagó: ${formatCatalogPrice(r.cross.tendered, r.cross.payCurrency)} (tasa 1 ${r.cross.payCurrency} = ${formatCatalogPrice(r.cross.rate, 'CUP')})`)
    out.push(`Vuelto: ${formatCatalogPrice(r.cross.changeCup, 'CUP')}`)
  }
  if (r.payments) {
    for (const p of r.payments) out.push(`${payLabel(p)}: ${formatCatalogPrice(p.amount, p.currency)}`)
    if (r.changeGiven) out.push(`Vuelto: ${formatCatalogPrice(r.changeGiven.amount, r.changeGiven.currency)}`)
  } else {
    out.push(`Pago: ${methodText(r)}`)
  }
  out.push('', '¡Gracias por su compra!')
  return out.join('\n')
}

// Enlace de WhatsApp: al número del cliente si lo hay (solo dígitos), si no, selector de chat.
export function whatsappShareUrl(text, phone) {
  let digits = String(phone ?? '').replace(/\D/g, '')
  if (digits.length === 8) digits = `53${digits}` // móvil de Cuba sin código de país
  return `https://wa.me/${digits.length >= 8 ? digits : ''}?text=${encodeURIComponent(text)}`
}

// PDF tipo ticket (80 mm de ancho, alto según el contenido).
export async function downloadPosReceiptPdf(r) {
  const { default: jsPDF } = await import('jspdf')
  const W = 80
  const M = 5
  const probe = new jsPDF({ unit: 'mm', format: [W, 400] })
  probe.setFontSize(8)
  const wrap = (text, width) => probe.splitTextToSize(String(text), width)

  const rows = r.lines.map((l) => ({
    name: wrap(l.name, W - 2 * M),
    detail: `${formatLineQty(l)} × ${formatCatalogPrice(l.unit_price, l.currency)}`,
    amount: formatCatalogPrice(l.amount, l.currency),
  }))
  const pendingLines = r.pending ? wrap(PENDING_NOTE, W - 2 * M) : []
  const height = 38 + (pendingLines.length ? pendingLines.length * 4 + 3 : 0)
    + rows.reduce((h, row) => h + row.name.length * 4 + 5, 0)
    + r.totals.length * 14 + (r.cross ? 18 : 0) + (r.payments ? (r.payments.length + (r.changeGiven ? 1 : 0)) * 4 : 0) + (r.customerName ? 5 : 0) + (r.loyalty ? 5 : 0) + (r.note ? 10 : 0) + 18

  const doc = new jsPDF({ unit: 'mm', format: [W, Math.max(height, 90)] })
  let y = 9
  const center = (text, size, bold = false) => {
    doc.setFont(undefined, bold ? 'bold' : 'normal')
    doc.setFontSize(size)
    doc.text(String(text), W / 2, y, { align: 'center' })
  }
  const rule = () => { doc.setDrawColor(190); doc.line(M, y, W - M, y); y += 4 }

  center(r.businessName, 12, true); y += 5
  center(`Ticket ${receiptFolio(r)}`, 9, true); y += 4
  center(format(r.date, 'dd/MM/yyyy HH:mm'), 8); y += 4
  if (pendingLines.length) {
    doc.setFont(undefined, 'bold'); doc.setFontSize(7)
    doc.text(pendingLines, W / 2, y, { align: 'center' }); y += pendingLines.length * 3 + 2
    doc.setFont(undefined, 'normal')
  }
  if (r.customerName) { center(`Cliente: ${r.customerName}`, 8); y += 4 }
  if (r.loyalty) {
    center(`${r.loyalty.groupName ? `Cliente ${r.loyalty.groupName}` : 'Cliente'} (-${r.loyalty.pct} %)`, 8); y += 4
  }
  y += 1; rule()

  doc.setFontSize(8)
  for (const row of rows) {
    doc.setFont(undefined, 'bold')
    doc.text(row.name, M, y)
    y += row.name.length * 4
    doc.setFont(undefined, 'normal')
    doc.text(row.detail, M, y)
    doc.text(row.amount, W - M, y, { align: 'right' })
    y += 5
  }
  rule()

  for (const t of r.totals) {
    doc.setFont(undefined, 'bold'); doc.setFontSize(10)
    doc.text(`Total ${t.currency}`, M, y)
    doc.text(formatCatalogPrice(t.amount, t.currency), W - M, y, { align: 'right' })
    y += 5
    if (!r.cross && r.method === 'cash' && t.received != null && t.received > t.amount) {
      doc.setFont(undefined, 'normal'); doc.setFontSize(8)
      doc.text(`Recibido ${formatCatalogPrice(t.received, t.currency)}`, M, y)
      doc.text(`Cambio ${formatCatalogPrice(t.change, t.currency)}`, W - M, y, { align: 'right' })
      y += 4
    }
    y += 1
  }
  doc.setFont(undefined, 'normal'); doc.setFontSize(8)
  if (r.cross) {
    doc.text(`Total en CUP`, M, y)
    doc.text(formatCatalogPrice(r.cross.totalCup, 'CUP'), W - M, y, { align: 'right' }); y += 4
    doc.text(`Pagó (1 ${r.cross.payCurrency} = ${formatCatalogPrice(r.cross.rate, 'CUP')})`, M, y)
    doc.text(formatCatalogPrice(r.cross.tendered, r.cross.payCurrency), W - M, y, { align: 'right' }); y += 4
    doc.setFont(undefined, 'bold')
    doc.text('Vuelto en CUP', M, y)
    doc.text(formatCatalogPrice(r.cross.changeCup, 'CUP'), W - M, y, { align: 'right' }); y += 5
    doc.setFont(undefined, 'normal')
  }
  if (r.payments) {
    for (const p of r.payments) {
      doc.text(payLabel(p), M, y)
      doc.text(formatCatalogPrice(p.amount, p.currency), W - M, y, { align: 'right' }); y += 4
    }
    if (r.changeGiven) {
      doc.setFont(undefined, 'bold')
      doc.text('Vuelto', M, y)
      doc.text(formatCatalogPrice(r.changeGiven.amount, r.changeGiven.currency), W - M, y, { align: 'right' }); y += 4
      doc.setFont(undefined, 'normal')
    }
    y += 1
  } else {
    doc.text(`Pago: ${methodText(r)}`, M, y); y += 5
  }
  if (r.note) {
    const noteLines = wrap(`Nota: ${r.note}`, W - 2 * M)
    doc.text(noteLines, M, y); y += noteLines.length * 4 + 1
  }
  y += 2
  doc.setTextColor(120)
  center('¡Gracias por su compra!', 8); y += 4
  center('Documento informativo. No es factura electrónica.', 6)

  doc.save(`ticket_${String(r.folio || (r.pending ? 'pendiente' : 'venta')).replace(/[^\w.-]+/g, '_')}.pdf`)
}
