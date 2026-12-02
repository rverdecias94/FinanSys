import { describe, expect, it } from 'vitest'
import { format } from 'date-fns'
import { parseCalendarDate } from './calendarDate'

describe('parseCalendarDate', () => {
  it('preserves the calendar day from a date-only value', () => {
    const date = parseCalendarDate('2026-12-02')

    expect(date).toBeInstanceOf(Date)
    expect(format(date, 'yyyy-MM-dd')).toBe('2026-12-02')
  })

  it('uses the calendar portion of timestamp values', () => {
    const date = parseCalendarDate('2026-12-02T00:00:00.000Z')

    expect(format(date, 'yyyy-MM-dd')).toBe('2026-12-02')
  })

  it('returns null for invalid values', () => {
    expect(parseCalendarDate('not-a-date')).toBeNull()
    expect(parseCalendarDate(null)).toBeNull()
  })
})
