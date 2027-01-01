import * as XLSX from 'xlsx'
import { saveAs } from 'file-saver'
import { sanitizeCellValue } from '@/utils/exportUtils'
import { MONTH_PERIOD, formatDuration, localDateKey, periodLabel } from '@/utils/statsCommon'
import { dayLabel, hourLabel } from '@/utils/statsLabels'

const pct = (ratio) => (ratio == null ? '' : Math.round(ratio * 100))
const trendText = (t) => (t.pct == null ? 'Sin ventas antes' : `${t.pct > 0 ? '+' : ''}${Math.round(t.pct * 100)} %`)

/** Filas «Indicador / Valor» (más «Moneda» cuando el valor es un importe). */
function summaryRows(entries) {
  return entries.map(([indicator, value, currency = '']) => ({ Indicador: indicator, Valor: value, Moneda: currency }))
}

function perDayRows(perDay, label) {
  return perDay.map((d) => ({ Fecha: d.key, Día: dayLabel(d.key), [label]: d.value }))
}

function perHourRows(perHour, label) {
  return perHour.map((h) => ({ Hora: hourLabel(h.key), [label]: h.value }))
}

function productRows(topProducts) {
  return topProducts.flatMap((p) => (
    p.revenue.length
      ? p.revenue.map((r, i) => ({ Producto: p.label, 'Unidades': i === 0 ? p.value : '', Moneda: r.currency, Importe: r.value }))
      : [{ Producto: p.label, 'Unidades': p.value, Moneda: '', Importe: '' }]
  ))
}

/** Hojas del Excel del Sitio Web (datos ya calculados por `buildStoreStats`). */
export function storeStatsSheets(stats, { period, days }) {
  const label = periodLabel(period ?? days)
  return [
    {
      name: 'Resumen',
      rows: summaryRows([
        ['Periodo', label],
        ['Pedidos recibidos', stats.total],
        ['Pendientes', stats.pending],
        ['Aceptados', stats.accepted],
        ['No aceptados', stats.rejected],
        ['Aceptación (%)', pct(stats.acceptanceRate)],
        ['Tiempo de respuesta típico', formatDuration(stats.medianResponseMinutes)],
        ...stats.sales.map((s) => ['Ventas aceptadas', s.value, s.currency]),
        ...(stats.couponDiscounts || []).map((d) => ['Descontado con cupones', d.amount, d.currency]),
        ...stats.trend.map((t) => [`Frente al periodo anterior (${trendText(t)})`, t.current - t.previous, t.currency]),
        ['Pedidos a recoger', stats.delivery.pickup],
        ['Pedidos con envío', stats.delivery.shipping],
      ]),
    },
    { name: 'Pedidos por día', rows: perDayRows(stats.perDay, 'Pedidos') },
    { name: 'Pedidos por hora', rows: perHourRows(stats.perHour, 'Pedidos') },
    { name: 'Productos más pedidos', rows: productRows(stats.topProducts) },
    { name: 'Zonas de envío', rows: stats.topZones.map((z) => ({ Zona: z.label, Pedidos: z.value })) },
  ]
}

/** Hojas del Excel del Mostrador (datos ya calculados por `buildPosStats`). */
export function posStatsSheets(stats, { period, days }) {
  const label = periodLabel(period ?? days)
  return [
    {
      name: 'Resumen',
      rows: summaryRows([
        ['Periodo', label],
        ['Ventas (tickets)', stats.tickets],
        ['Anuladas', stats.voidedTickets],
        ...stats.sales.map((s) => ['Vendido', s.value, s.currency]),
        ...stats.trend.map((t) => [`Frente al periodo anterior (${trendText(t)})`, t.current - t.previous, t.currency]),
      ]),
    },
    { name: 'Ventas por día', rows: perDayRows(stats.perDay, 'Ventas') },
    { name: 'Ventas por hora', rows: perHourRows(stats.perHour, 'Ventas') },
    { name: 'Medios de cobro', rows: stats.payments.map((p) => ({ 'Medio de cobro': p.label, Tickets: p.value })) },
    { name: 'Productos más vendidos', rows: productRows(stats.topProducts) },
  ]
}

/** Hojas del Excel de Ganancia (`buildProfitStats`). Canal y reposición solo van con Élite. */
export function profitStatsSheets(stats, { period, isElite = false, replacement = null }) {
  const warn = (list, reason) => list.map((p) => ({
    Producto: p.name, Aviso: reason, Cantidad: p.qty, Precio: p.price, Costo: p.cost || '', Moneda: p.currency,
  }))
  const money = (t) => ({ Vendido: t.revenue, Costo: t.cost, Ganancia: t.profit, 'Margen (%)': pct(t.margin), Moneda: t.currency })
  return [
    {
      name: 'Resumen',
      rows: summaryRows([
        ['Periodo', periodLabel(period)],
        ...stats.totals.flatMap((t) => [
          ['Ganancia', t.profit, t.currency],
          ['Vendido', t.revenue, t.currency],
          ['Costo de la mercancía', t.cost, t.currency],
          ['Margen (%)', pct(t.margin), t.currency],
        ]),
        ...stats.excluded.map((e) => ['Vendido sin contar (falta costo o es dudoso)', e.value, e.currency]),
        ...(isElite && replacement ? [['Ganancia si repones hoy', replacement.profit, replacement.currency]] : []),
      ]),
    },
    {
      name: 'Por producto',
      rows: stats.totals.flatMap((t) => t.products.map((p) => ({
        Producto: p.name, Cantidad: p.qty, ...money({ ...p, currency: t.currency }),
      }))),
    },
    ...(isElite ? [{
      name: 'Por canal',
      rows: stats.channels.flatMap((c) => c.totals.map((t) => ({ Canal: c.label, ...money(t) }))),
    }] : []),
    {
      name: 'Avisos',
      rows: [
        ...warn(stats.belowCost, 'Vendido por debajo del costo'),
        ...warn(stats.doubtful, 'Revisa el costo: parece de otra moneda'),
        ...warn(stats.missingCost, 'Sin costo registrado'),
      ],
    },
  ]
}

/** Nombre de archivo: estadisticas-sitio-web-30-dias-2026-12-13 (o …-mes-actual-…) */
export function statsFilename(kind, period, now = new Date()) {
  const span = period === MONTH_PERIOD ? 'mes-actual' : `${period}-dias`
  return `estadisticas-${kind}-${span}-${localDateKey(now)}`
}

/** Libro de Excel con una hoja por bloque. Las hojas vacías se omiten salvo el Resumen. */
export function exportStatsWorkbook(sheets, filename) {
  const wb = XLSX.utils.book_new()
  sheets.forEach((sheet, i) => {
    if (i > 0 && sheet.rows.length === 0) return
    const rows = sheet.rows.map((row) => Object.fromEntries(
      Object.entries(row).map(([k, v]) => [k, typeof v === 'string' ? sanitizeCellValue(v) : v]),
    ))
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), sheet.name.slice(0, 31))
  })
  const buffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' })
  saveAs(
    new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    `${filename}.xlsx`,
  )
}
