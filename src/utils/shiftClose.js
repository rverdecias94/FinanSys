// F5·B — Arqueo del cajón al cerrar el turno del Mostrador. Lógica pura (sin Supabase ni React).
// Esperado (por moneda) = fondo inicial + cobros en EFECTIVO del turno, ya netos de vuelto y de los
// cambios de moneda (`mostrador_fx`). Las transferencias no entran en el cajón: solo se informan.
// El servidor (`pos_close_shift`) recalcula el esperado con la misma regla; esto es la vista en vivo.
import { totalsByShiftCurrency } from '@/utils/posShift'

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100

/** Importe tecleado → número ≥ 0 con 2 decimales. '' → null (sin contar). Inválido → NaN. Coma o punto. */
export function parseCashInput(text) {
  const t = String(text ?? '').trim().replace(',', '.')
  if (t === '') return null
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(t)) return Number.NaN
  return Number(t)
}

/**
 * Filas del arqueo por moneda.
 * @param totals   `report.totals` de pos_shift_report (por caja y moneda).
 * @param opening  { CUR: texto } fondo inicial tecleado (vacío = 0).
 * @param counted  { CUR: texto } efectivo contado (vacío = aún sin contar).
 */
export function buildArqueo({ totals = [], opening = {}, counted = {} } = {}) {
  const byCur = totalsByShiftCurrency(totals)
  return byCur.map((c) => {
    const open = parseCashInput(opening[c.currency])
    const cnt = parseCashInput(counted[c.currency])
    const sales = round2(c.cash_total)
    const openVal = open == null ? 0 : open
    const expected = Number.isNaN(open) ? null : round2(openVal + sales)
    const countedVal = cnt
    const difference = expected == null || countedVal == null || Number.isNaN(countedVal)
      ? null
      : round2(countedVal - expected)
    let state = 'pending'
    if (Number.isNaN(open) || Number.isNaN(cnt)) state = 'invalid'
    else if (difference != null) state = difference === 0 ? 'ok' : difference > 0 ? 'over' : 'short'
    return {
      currency: c.currency,
      opening: openVal,
      sales,
      transfers: round2(c.other_total),
      expected,
      counted: countedVal,
      difference,
      state,
    }
  })
}

/** ¿Se puede guardar el cierre? Hay monedas y cada una tiene fondo válido y efectivo contado válido. */
export function arqueoReady(rows = []) {
  return rows.length > 0 && rows.every((r) => r.state === 'ok' || r.state === 'over' || r.state === 'short')
}

/** Cuerpo para `pos_close_shift`: { opening, counted } con números por moneda. */
export function arqueoPayload(rows = []) {
  const opening = {}
  const counted = {}
  for (const r of rows) {
    opening[r.currency] = r.opening
    counted[r.currency] = r.counted
  }
  return { opening, counted }
}

/** Texto corto del resultado de una moneda: «Cuadra», «Sobran 50» o «Faltan 50» (importe sin formato). */
export function differenceWord(difference) {
  if (difference == null) return ''
  if (difference === 0) return 'Cuadra'
  return difference > 0 ? 'Sobrante' : 'Faltante'
}
