import { isValid, parseISO } from 'date-fns'

export function parseCalendarDate(value) {
  if (value instanceof Date) {
    if (!isValid(value)) return null
    return new Date(value.getFullYear(), value.getMonth(), value.getDate())
  }

  if (typeof value !== 'string' || !value) return null
  const dateOnly = value.slice(0, 10)
  const parsed = parseISO(dateOnly)
  return isValid(parsed) ? parsed : null
}
