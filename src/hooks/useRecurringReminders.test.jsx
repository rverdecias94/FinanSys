import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const svc = vi.hoisted(() => ({
  rows: [],
  listDueReminderTemplates: vi.fn(async () => []),
  upsertReminderEvent: vi.fn(async () => {}),
  listOpenReminders: vi.fn(async () => svc.rows),
  resolveReminder: vi.fn(async () => {}),
  snoozeReminder: vi.fn(async () => {}),
  postponeReminder: vi.fn(async () => {}),
  runRecurringCatchup: vi.fn(async () => ({ created: 1, first_tx: 1, dates: [], more: false })),
  listUnreadAutoNotifications: vi.fn(async () => []),
  markAutoNotificationsRead: vi.fn(async () => {}),
}))

const center = vi.hoisted(() => ({ createBusinessNotification: vi.fn(async () => 'id') }))
const sound = vi.hoisted(() => ({ playNotificationSoundIfEnabled: vi.fn(async () => true) }))
vi.mock('@/utils/notificationSound', () => sound)
vi.mock('@/services/notificationsCenter', () => center)
vi.mock('@/services/recurringTransactions', () => svc)
vi.mock('@/hooks/useSession', () => ({ useSession: () => ({ session: { user: { id: 'u1' } } }) }))
vi.mock('@/context/BusinessContext', () => ({
  useBusiness: () => ({ businessId: 'b1', loading: false }),
}))
vi.mock('@/context/PermissionContext', () => ({
  usePermissions: () => ({ hasPermission: () => true, isOwner: true, loading: false }),
}))
vi.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => true }))
vi.mock('@/services/notifications', () => ({
  notify: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
  getSupabaseErrorMessage: (e) => String(e),
}))

import { useRecurringReminders } from './useRecurringReminders'

function wrapper({ children }) {
  const qc = new QueryClient()
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>
}

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

describe('useRecurringReminders (tiempo real)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 7, 14, 0, 0))
    svc.rows = []
    Object.values(svc).forEach((f) => typeof f?.mockClear === 'function' && f.mockClear())
    sound.playNotificationSoundIfEnabled.mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('un aplazamiento reaparece solo a la hora exacta, sin recargar', async () => {
    const snoozeAt = new Date(2026, 11, 7, 14, 15, 0).toISOString()
    svc.rows = [{ id: 'r1', recurring_id: 't1', state: 'pending', due_date: '2026-12-07' }]

    const { result } = renderHook(() => useRecurringReminders(), { wrapper })
    await flush()
    expect(result.current.currentReminder?.id).toBe('r1')

    // El usuario aplaza: el servidor lo marca como snoozed y deja de ser accionable
    svc.rows = [{ id: 'r1', recurring_id: 't1', state: 'snoozed', snooze_until: snoozeAt }]
    await act(async () => {
      await result.current.handleSnooze('r1', snoozeAt)
    })
    await flush()
    expect(result.current.currentReminder).toBeNull()

    // 14 min después sigue oculto (se vacía el intervalo de seguridad varias veces)
    await flush(14 * 60 * 1000)
    expect(result.current.currentReminder).toBeNull()

    // Llega la hora exacta → reaparece solo
    await flush(60 * 1000 + 500)
    expect(result.current.currentReminder?.id).toBe('r1')
  })

  it('suena al aparecer la tarjeta, no se repite en cada evaluación y vuelve a sonar al reaparecer', async () => {
    const snoozeAt = new Date(2026, 11, 7, 14, 15, 0).toISOString()
    svc.rows = [{ id: 'r1', recurring_id: 't1', state: 'pending', due_date: '2026-12-07' }]
    const { result } = renderHook(() => useRecurringReminders(), { wrapper })
    await flush()
    expect(result.current.currentReminder?.id).toBe('r1')
    expect(sound.playNotificationSoundIfEnabled).toHaveBeenCalledTimes(1)

    // Evaluaciones siguientes con el mismo recordatorio a la vista: sin sonido repetido
    await flush(46_000)
    await flush(46_000)
    expect(sound.playNotificationSoundIfEnabled).toHaveBeenCalledTimes(1)

    // Aplaza: sale de la vista; al vencer el aplazamiento reaparece y suena otra vez
    svc.rows = [{ id: 'r1', recurring_id: 't1', state: 'snoozed', snooze_until: snoozeAt }]
    await act(async () => { await result.current.handleSnooze('r1', snoozeAt) })
    await flush()
    expect(sound.playNotificationSoundIfEnabled).toHaveBeenCalledTimes(1)
    await flush(15 * 60 * 1000 + 500)
    expect(result.current.currentReminder?.id).toBe('r1')
    expect(sound.playNotificationSoundIfEnabled).toHaveBeenCalledTimes(2)
  })

  it('no suena si no hay recordatorios a la vista', async () => {
    renderHook(() => useRecurringReminders(), { wrapper })
    await flush()
    await flush(46_000)
    expect(sound.playNotificationSoundIfEnabled).not.toHaveBeenCalled()
  })

  it('el intervalo de seguridad detecta recordatorios nuevos', async () => {
    const { result } = renderHook(() => useRecurringReminders(), { wrapper })
    await flush()
    expect(result.current.currentReminder).toBeNull()

    svc.rows = [{ id: 'r9', recurring_id: 't9', state: 'pending', due_date: '2026-12-07' }]
    await flush(46_000)
    expect(result.current.currentReminder?.id).toBe('r9')
  })

  it('re-chequea al volver a enfocar la ventana', async () => {
    const { result } = renderHook(() => useRecurringReminders(), { wrapper })
    await flush()
    const callsBefore = svc.listOpenReminders.mock.calls.length

    svc.rows = [{ id: 'r5', recurring_id: 't5', state: 'pending', due_date: '2026-12-07' }]
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    await flush()
    expect(svc.listOpenReminders.mock.calls.length).toBeGreaterThan(callsBefore)
    expect(result.current.currentReminder?.id).toBe('r5')
  })

  it('limpia temporizadores al desmontar', async () => {
    svc.rows = [
      { id: 'r1', recurring_id: 't1', state: 'snoozed', snooze_until: new Date(2026, 11, 7, 14, 30).toISOString() },
    ]
    const { unmount } = renderHook(() => useRecurringReminders(), { wrapper })
    await flush()
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('el contador cuenta los atendidos de la tanda', async () => {
    svc.rows = [
      { id: 'a', recurring_id: 't1', state: 'pending', due_date: '2026-12-07' },
      { id: 'b', recurring_id: 't2', state: 'pending', due_date: '2026-12-07' },
    ]
    const { result } = renderHook(() => useRecurringReminders(), { wrapper })
    await flush()
    expect(result.current.total).toBe(2)
    expect(result.current.currentIndex).toBe(0)

    svc.rows = [svc.rows[1]]
    await act(async () => {
      await result.current.handleRegister('a', 't1')
    })
    await flush()
    expect(result.current.currentReminder?.id).toBe('b')
    expect(result.current.currentIndex).toBe(1)
    expect(result.current.total).toBe(2)
  })

  it('con el centro disponible deja UN aviso en la campana por recordatorio (aunque se reconsulte)', async () => {
    center.createBusinessNotification.mockClear()
    svc.rows = [
      { id: 'r1', recurring_id: 't1', state: 'pending', due_date: '2026-12-07', recurring: { description: 'Alquiler', amount: 100, currency: 'CUP' } },
    ]
    renderHook(() => useRecurringReminders({ notificationsReady: true, notificationsAvailable: true }), { wrapper })
    await flush()
    await flush(46_000)
    await flush(46_000)
    expect(center.createBusinessNotification).toHaveBeenCalledTimes(1)
    expect(center.createBusinessNotification.mock.calls[0][0]).toMatchObject({
      type: 'recurring_due',
      dedupeKey: 'recurring_due:r1:2026-12-07',
    })
  })

  it('sin el centro no crea avisos', async () => {
    center.createBusinessNotification.mockClear()
    svc.rows = [{ id: 'r2', recurring_id: 't2', state: 'pending', due_date: '2026-12-07' }]
    renderHook(() => useRecurringReminders({ notificationsReady: true, notificationsAvailable: false }), { wrapper })
    await flush()
    expect(center.createBusinessNotification).not.toHaveBeenCalled()
  })
})
