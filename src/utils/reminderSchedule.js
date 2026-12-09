import { todayLocalIso } from '@/utils/dailyFxReminder'

/**
 * Lógica pura del recordatorio de pago en tiempo real.
 * El hook `useRecurringReminders` la usa para saber cuándo volver a mostrar el aviso.
 */

/** Evento global: pide volver a mostrar los avisos de pago que se minimizaron. */
export const REMINDERS_REOPEN_EVENT = 'gestia:reminders-reopen'

/** Cuántas tarjetas se apilan a la vez; el resto se resume como "+N más". */
export const MAX_STACKED_REMINDERS = 3

/**
 * Identidad visible de un recordatorio. Cambia cuando vuelve tras aplazarlo o posponerlo,
 * así un aviso minimizado reaparece solo cuando de verdad vuelve a tocar.
 */
export function reminderViewKey(r) {
  return `${r.id}|${r.snooze_until || ''}|${r.postponed_to || ''}`
}

/**
 * "HH:mm" elegida por el usuario (hora local de hoy) → instante absoluto ISO (UTC).
 * `snooze_until` es timestamptz: si se enviara "2026-12-07T15:00:00" sin zona,
 * Postgres lo leería como UTC y en Cuba (UTC-5) se adelantaría 5 horas.
 */
export function buildSnoozeUntilIso(timeStr, now = new Date()) {
  const [h, m] = String(timeStr).split(':').map(Number)
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h || 0, m || 0, 0, 0)
  return d.toISOString()
}

/** Filas abiertas (pending/snoozed/postponed) que ya toca mostrar. */
export function selectActionableReminders(rows, now = new Date(), today = todayLocalIso(now)) {
  return (rows || []).filter((r) => {
    if (r.state === 'pending') return true
    if (r.state === 'snoozed') return Boolean(r.snooze_until) && new Date(r.snooze_until) <= now
    if (r.state === 'postponed') return Boolean(r.postponed_to) && r.postponed_to <= today
    return false
  })
}

/** Ms hasta el próximo aplazado futuro (para un setTimeout clavado), o null. */
export function nextSnoozeDelayMs(rows, now = new Date()) {
  let best = null
  for (const r of rows || []) {
    if (r.state !== 'snoozed' || !r.snooze_until) continue
    const diff = new Date(r.snooze_until).getTime() - now.getTime()
    if (diff > 0 && (best === null || diff < best)) best = diff
  }
  return best
}

/**
 * Mezcla la cola visible con la lista fresca del servidor sin saltar de recordatorio:
 * mantiene el orden actual, quita los que ya no están y añade los nuevos al final.
 */
export function mergeReminderQueue(prev, fresh) {
  const freshById = new Map(fresh.map((r) => [r.id, r]))
  const kept = prev.filter((r) => freshById.has(r.id)).map((r) => freshById.get(r.id))
  const keptIds = new Set(kept.map((r) => r.id))
  const added = fresh.filter((r) => !keptIds.has(r.id))
  const next = [...kept, ...added]
  const same =
    next.length === prev.length &&
    next.every((r, i) => r.id === prev[i].id && r.state === prev[i].state)
  return same ? prev : next
}
