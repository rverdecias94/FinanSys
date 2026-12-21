import { parseISO, isValid, format } from 'date-fns'
import { todayLocalIso } from '@/utils/dailyFxReminder'
import { snapToWeekday } from '@/utils/weekdays'

/** Misma lógica que advance_recurring_date en Postgres (calendario local). */
export function advanceRecurringDateLocal(dateInput, frequency, weekdays = null) {
  const d = typeof dateInput === 'string'
    ? parseISO(dateInput.length <= 10 ? dateInput : dateInput.slice(0, 10))
    : new Date(dateInput)
  if (!isValid(d)) return null
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  switch (frequency) {
    case 'daily': {
      x.setDate(x.getDate() + 1)
      const next = snapToWeekday(x, weekdays)
      x.setTime(next.getTime())
      break
    }
    case 'weekly':
      x.setDate(x.getDate() + 7)
      break
    case 'biweekly':
      x.setDate(x.getDate() + 14)
      break
    case 'monthly':
      x.setMonth(x.getMonth() + 1)
      break
    case 'yearly':
      x.setFullYear(x.getFullYear() + 1)
      break
    default:
      break
  }
  return format(x, 'yyyy-MM-dd')
}

/** Fecha «Próxima» legible: si toca hoy y aún no se generó, mostrar el siguiente periodo. */
export function effectiveNextRunForDisplay(item) {
  const raw = item?.next_run
  if (!raw) return null
  const day = String(raw).slice(0, 10)
  const today = todayLocalIso()
  if (day < today) return day
  if (day > today) return day
  const freq = item?.frequency
  if (!freq || freq === 'daily') return day
  const lastGen = item?.last_generated_at
    ? String(item.last_generated_at).slice(0, 10)
    : null
  if (lastGen === today) return advanceRecurringDateLocal(day, freq, item?.weekdays) || day
  return advanceRecurringDateLocal(day, freq, item?.weekdays) || day
}