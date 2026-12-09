import { describe, it, expect } from 'vitest'
import {
  buildSnoozeUntilIso,
  selectActionableReminders,
  nextSnoozeDelayMs,
  mergeReminderQueue,
  reminderViewKey,
  MAX_STACKED_REMINDERS,
} from './reminderSchedule'

// 7 dic 2026, 14:00 hora local del navegador
const NOW = new Date(2026, 11, 7, 14, 0, 0, 0)

describe('buildSnoozeUntilIso', () => {
  it('convierte la hora local elegida a un instante absoluto (ISO con Z)', () => {
    const iso = buildSnoozeUntilIso('15:30', NOW)
    expect(iso.endsWith('Z')).toBe(true)
    // al reinterpretarlo en local debe ser hoy a las 15:30, no 5 h antes/después
    const d = new Date(iso)
    expect(d.getFullYear()).toBe(2026)
    expect(d.getMonth()).toBe(11)
    expect(d.getDate()).toBe(7)
    expect(d.getHours()).toBe(15)
    expect(d.getMinutes()).toBe(30)
  })
})

describe('selectActionableReminders', () => {
  const rows = [
    { id: 'a', state: 'pending' },
    { id: 'b', state: 'snoozed', snooze_until: new Date(2026, 11, 7, 13, 59).toISOString() },
    { id: 'c', state: 'snoozed', snooze_until: new Date(2026, 11, 7, 14, 1).toISOString() },
    { id: 'd', state: 'postponed', postponed_to: '2026-12-07' },
    { id: 'e', state: 'postponed', postponed_to: '2026-12-08' },
    { id: 'f', state: 'resolved' },
    { id: 'g', state: 'snoozed', snooze_until: null },
  ]

  it('incluye pendientes, aplazados vencidos y pospuestos de hoy o antes', () => {
    const ids = selectActionableReminders(rows, NOW).map((r) => r.id)
    expect(ids).toEqual(['a', 'b', 'd'])
  })

  it('un aplazado aparece justo cuando llega su hora', () => {
    const exact = [{ id: 'x', state: 'snoozed', snooze_until: NOW.toISOString() }]
    expect(selectActionableReminders(exact, NOW)).toHaveLength(1)
  })
})

describe('nextSnoozeDelayMs', () => {
  it('devuelve los ms hasta el próximo aplazado futuro', () => {
    const rows = [
      { id: 'b', state: 'snoozed', snooze_until: new Date(2026, 11, 7, 14, 30).toISOString() },
      { id: 'c', state: 'snoozed', snooze_until: new Date(2026, 11, 7, 14, 10).toISOString() },
      { id: 'x', state: 'snoozed', snooze_until: new Date(2026, 11, 7, 13, 0).toISOString() },
    ]
    expect(nextSnoozeDelayMs(rows, NOW)).toBe(10 * 60 * 1000)
  })

  it('devuelve null si no hay aplazados futuros', () => {
    expect(nextSnoozeDelayMs([{ id: 'a', state: 'pending' }], NOW)).toBeNull()
    expect(nextSnoozeDelayMs([], NOW)).toBeNull()
  })
})

describe('mergeReminderQueue', () => {
  it('conserva el orden actual, quita los resueltos y añade los nuevos al final', () => {
    const prev = [{ id: 'a' }, { id: 'b' }]
    const fresh = [{ id: 'c' }, { id: 'b' }, { id: 'a' }]
    expect(mergeReminderQueue(prev, fresh).map((r) => r.id)).toEqual(['a', 'b', 'c'])
    expect(mergeReminderQueue(prev, [{ id: 'b' }]).map((r) => r.id)).toEqual(['b'])
  })

  it('devuelve la misma referencia si nada cambia (evita renders inútiles)', () => {
    const prev = [{ id: 'a', state: 'pending' }]
    expect(mergeReminderQueue(prev, [{ id: 'a', state: 'pending' }])).toBe(prev)
  })
})

describe('reminderViewKey / apilado', () => {
  it('cambia cuando el recordatorio vuelve tras aplazarlo o posponerlo', () => {
    const base = { id: 'r1', state: 'pending' }
    expect(reminderViewKey(base)).toBe(reminderViewKey({ ...base }))
    expect(reminderViewKey({ ...base, state: 'snoozed', snooze_until: '2026-12-07T20:00:00Z' })).not.toBe(reminderViewKey(base))
    expect(reminderViewKey({ ...base, state: 'postponed', postponed_to: '2026-12-20' })).not.toBe(reminderViewKey(base))
  })

  it('apila como máximo 3 tarjetas', () => {
    expect(MAX_STACKED_REMINDERS).toBe(3)
  })
})
