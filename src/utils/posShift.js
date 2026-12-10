// Cierre de turno del mostrador (Fase 4): lógica pura sobre el informe de `pos_shift_report`.
// Sin Supabase ni React, para poder probarla.

/** Agrupa las líneas del informe por ticket (folio): un ticket multimoneda son varias filas. */
export function groupSalesByFolio(sales = []) {
  const byFolio = new Map()
  for (const s of sales) {
    const key = s.folio || `tx-${s.id}`
    if (!byFolio.has(key)) {
      byFolio.set(key, {
        folio: s.folio || null,
        soldAt: s.sold_at || null,
        mine: Boolean(s.mine),
        paymentMethod: s.payment_method || 'cash',
        paymentLabel: s.payment_label || null,
        description: s.description || '',
        payCurrency: s.pay_currency || null,
        payTendered: s.pay_tendered != null ? Number(s.pay_tendered) : null,
        changeCup: s.change_cup != null ? Number(s.change_cup) : null,
        rows: [],
      })
    }
    byFolio.get(key).rows.push(s)
  }
  return [...byFolio.values()].map((t) => {
    const active = t.rows.filter((r) => r.status !== 'void')
    return {
      ...t,
      voided: active.length === 0,
      // Ids que aún se pueden anular (reverse_sale es idempotente, pero no repetimos).
      reversibleIds: active.map((r) => Number(r.id)),
      amounts: t.rows.map((r) => ({ currency: r.currency, amount: Number(r.amount), void: r.status === 'void' })),
    }
  })
}

/** Texto corto de los productos del ticket a partir de la descripción «Venta mostrador R-000001 · Cola ×2». */
export function ticketItemsText(description = '') {
  const idx = description.indexOf(' · ')
  return idx >= 0 ? description.slice(idx + 3) : ''
}

/** Totales de todas las cajas de una moneda (para el pie «Total {moneda}»). */
export function totalsByShiftCurrency(totals = []) {
  const out = {}
  for (const t of totals) {
    const cur = t.currency
    out[cur] ||= { currency: cur, total: 0, cash_total: 0, other_total: 0 }
    out[cur].total += Number(t.total) || 0
    out[cur].cash_total += Number(t.cash_total) || 0
    out[cur].other_total += Number(t.other_total) || 0
  }
  return Object.values(out).sort((a, b) => a.currency.localeCompare(b.currency))
}

/** Inicio del turno: «HH:mm» del día de hoy (fecha local del cliente) → ISO con zona; '' = todo el día. */
export function shiftSinceIso(dateIso, timeHHmm) {
  if (!timeHHmm) return null
  const [y, m, d] = dateIso.split('-').map(Number)
  const [hh, mm] = timeHHmm.split(':').map(Number)
  if (![y, m, d, hh, mm].every(Number.isFinite)) return null
  return new Date(y, m - 1, d, hh, mm, 0, 0).toISOString()
}

/** ¿Puede esta persona anular ventas? Titular, o miembro con finanzas.edit + warehouse.move (lo que exige reverse_sale). */
export function canReverseSales({ isOwner, hasPermission }) {
  return Boolean(isOwner || (hasPermission('finanzas.edit') && hasPermission('warehouse.move')))
}
