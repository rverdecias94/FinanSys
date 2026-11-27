import { describe, it, expect, vi } from 'vitest'

vi.mock('@/utils/dailyFxReminder', () => ({ todayLocalIso: () => '2026-11-26' }))

import { advanceRecurringDateLocal, effectiveNextRunForDisplay } from '@/utils/recurringSchedule'

describe('recurringSchedule', () => {
  it('advance monthly', () => {
    expect(advanceRecurringDateLocal('2026-11-26', 'monthly')).toBe('2026-12-26')
  })

  it('effectiveNextRunForDisplay monthly en día de inicio sin generar', () => {
    const display = effectiveNextRunForDisplay({
      next_run: '2026-11-26',
      frequency: 'monthly',
      last_generated_at: null,
    })
    expect(display).toBe('2026-12-26')
  })
})