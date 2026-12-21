import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSession } from '@/hooks/useSession'
import { useBusiness } from '@/context/BusinessContext'
import { usePermissions } from '@/context/PermissionContext'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'
import {
  listDueReminderTemplates,
  upsertReminderEvent,
  listOpenReminders,
  resolveReminder,
  snoozeReminder,
  postponeReminder,
  runRecurringCatchup,
  listUnreadAutoNotifications,
  markAutoNotificationsRead,
} from '@/services/recurringTransactions'
import { todayLocalIso } from '@/utils/dailyFxReminder'
import { catchupMessage } from '@/utils/recurringCatchup'
import { createBusinessNotification } from '@/services/notificationsCenter'
import { buildRecurringDueNotification } from '@/utils/clientNotifications'
import { playNotificationSoundIfEnabled } from '@/utils/notificationSound'
import {
  selectActionableReminders,
  nextSnoozeDelayMs,
  mergeReminderQueue,
} from '@/utils/reminderSchedule'

// Red de seguridad: reconsulta cada ~45 s por si el temporizador exacto se perdió
// (pestaña dormida, otro dispositivo, cambio de día).
const POLL_MS = 45_000
// setTimeout no admite más de 2^31-1 ms.
const MAX_TIMEOUT_MS = 2_000_000_000

/**
 * Recordatorios de pago en tiempo real: detecta plantillas recurrentes en modo
 * "recordatorio" vencidas, crea los eventos y expone el estado para que
 * RecurringReminderAlert los muestre como tarjetas no bloqueantes.
 *
 * Se vuelve a evaluar (a) al entrar, (b) a la hora exacta de un aplazamiento
 * (setTimeout), (c) cada ~45 s, y (d) al volver a la pestaña/ventana.
 */
export function useRecurringReminders({ notificationsReady = false, notificationsAvailable = false } = {}) {
  const { session } = useSession()
  const { businessId, loading: businessLoading } = useBusiness()
  const { hasPermission, isOwner, loading: permissionsLoading } = usePermissions()
  const online = useOnlineStatus()
  const queryClient = useQueryClient()
  const autoNotifsRanRef = useRef(false)
  const timerRef = useRef(null)
  const refreshRef = useRef(null)
  const mutationAtRef = useRef(0)
  const templatesDayRef = useRef(null)
  const notifiedRef = useRef(new Set())
  const centerRef = useRef(false)
  const shownIdsRef = useRef(new Set()) // recordatorios que ya estaban a la vista en la evaluación anterior

  const [queue, setQueue] = useState([])
  // Recordatorios ya atendidos en esta tanda (para el contador "2 de 3").
  const [done, setDone] = useState(0)

  const userId = session?.user?.id
  useEffect(() => {
    centerRef.current = notificationsAvailable
  }, [notificationsAvailable])
  const canCreate = isOwner || hasPermission('finanzas.create')
  const enabled = Boolean(
    online && !businessLoading && !permissionsLoading && userId && businessId && canCreate,
  )

  const refresh = useCallback(
    async ({ syncTemplates = false } = {}) => {
      const startedAt = Date.now()
      try {
        const today = todayLocalIso()
        if (syncTemplates || templatesDayRef.current !== today) {
          const templates = await listDueReminderTemplates({ userId, businessId })
          for (const tpl of templates) {
            await upsertReminderEvent({
              userId,
              businessId,
              recurringId: tpl.id,
              dueDate: tpl.next_run,
            })
          }
          templatesDayRef.current = today
        }
        const rows = await listOpenReminders({ userId, businessId })
        // Si el usuario atendió uno mientras consultábamos, esta lista ya es vieja:
        // su propio refresh posterior recalcula todo.
        if (mutationAtRef.current > startedAt) return

        const now = new Date()
        const actionable = selectActionableReminders(rows, now)
        setQueue((prev) => mergeReminderQueue(prev, actionable))

        // Suena (si el usuario activó el sonido) cuando aparece una tarjeta que no estaba a la vista:
        // al entrar, o cuando vence un «Aplazar». Las evaluaciones siguientes no repiten el aviso.
        const previouslyShown = shownIdsRef.current
        shownIdsRef.current = new Set(actionable.map((r) => r.id))
        if (actionable.some((r) => !previouslyShown.has(r.id))) playNotificationSoundIfEnabled()

        // Deja el aviso en la campana (historial). Una vez por recordatorio; el servidor
        // además lo deduplica y respeta el switch "Pago recurrente que vence hoy".
        if (centerRef.current) {
          for (const r of actionable) {
            if (notifiedRef.current.has(r.id)) continue
            notifiedRef.current.add(r.id)
            const n = buildRecurringDueNotification(r)
            if (n) createBusinessNotification(n)
          }
        }

        // Temporizador exacto para el próximo aplazamiento.
        clearTimeout(timerRef.current)
        timerRef.current = null
        const delay = nextSnoozeDelayMs(rows, now)
        if (delay !== null) {
          timerRef.current = setTimeout(
            () => refreshRef.current?.(),
            Math.min(delay + 250, MAX_TIMEOUT_MS),
          )
        }
      } catch {
        // silencioso: no bloquear la app; el siguiente ciclo reintenta
      }
    },
    [userId, businessId],
  )

  useEffect(() => {
    refreshRef.current = refresh
  }, [refresh])

  useEffect(() => {
    if (!enabled) return undefined
    refresh({ syncTemplates: true })

    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') refresh()
    }, POLL_MS)
    const onWake = () => {
      if (document.visibilityState === 'visible') refresh({ syncTemplates: true })
    }
    document.addEventListener('visibilitychange', onWake)
    window.addEventListener('focus', onWake)

    return () => {
      clearInterval(interval)
      clearTimeout(timerRef.current)
      timerRef.current = null
      document.removeEventListener('visibilitychange', onWake)
      window.removeEventListener('focus', onWake)
    }
  }, [enabled, refresh])

  // Pagos que registró el cron mientras no había sesión. Con el centro de notificaciones
  // ya llegan a la campana (trigger en BD): aquí solo se marcan leídos. Sin el centro
  // (migración sin aplicar) se conserva el aviso en toast de siempre. Una vez por sesión.
  useEffect(() => {
    if (autoNotifsRanRef.current || !enabled || !notificationsReady) return
    autoNotifsRanRef.current = true

    async function run() {
      try {
        const autoNotifs = await listUnreadAutoNotifications({ userId, businessId })
        if (autoNotifs.length > 0) {
          if (!notificationsAvailable) {
            if (autoNotifs.length === 1) {
              const n = autoNotifs[0]
              const amt = `${Number(n.amount).toLocaleString('es-CU', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ${n.currency}`
              notify.success(`Registrado automáticamente: ${n.description} · ${amt}`)
            } else {
              const names = autoNotifs.map((n) => n.description).join(', ')
              notify.success(`${autoNotifs.length} pagos registrados automáticamente: ${names}`)
            }
          }
          await markAutoNotificationsRead({ userId, businessId })
          queryClient.invalidateQueries({ queryKey: ['transactions'] })
          queryClient.invalidateQueries({ queryKey: ['dashboard'] })
          queryClient.invalidateQueries({ queryKey: ['accounts'] })
        }
      } catch {
        // silencioso
      }
    }

    run()
  }, [enabled, notificationsReady, notificationsAvailable, userId, businessId, queryClient])

  // Al vaciarse la cola termina la tanda: el contador vuelve a empezar.
  const queueLength = queue.length
  useEffect(() => {
    if (queueLength === 0) setDone(0)
  }, [queueLength])

  // Quita el recordatorio atendido de la cola y recalcula (rearma el temporizador).
  const advance = (reminderId) => {
    mutationAtRef.current = Date.now()
    setQueue((q) => q.filter((r) => r.id !== reminderId))
    setDone((d) => d + 1)
    refreshRef.current?.()
  }

  const invalidateFinance = () => {
    queryClient.invalidateQueries({ queryKey: ['transactions'] })
    queryClient.invalidateQueries({ queryKey: ['dashboard'] })
    queryClient.invalidateQueries({ queryKey: ['filteredTotals'] })
    queryClient.invalidateQueries({ queryKey: ['accounts'] })
    queryClient.invalidateQueries({ queryKey: ['recurring-transactions'] })
    queryClient.invalidateQueries({ queryKey: ['open-accounts'] })
    queryClient.invalidateQueries({ queryKey: ['aging'] })
  }

  const handleRegister = async (reminderId, recurringId) => {
    try {
      const result = await runRecurringCatchup(recurringId)
      await resolveReminder(reminderId, { userId, businessId })
      const msg = catchupMessage(result)
      if (msg.kind === 'success') notify.success(msg.text)
      else notify.info(msg.text)
      // Si el tope dejó días por recuperar, vuelve a evaluar las plantillas para crear el siguiente aviso.
      if (result?.more) templatesDayRef.current = null
      invalidateFinance()
    } catch (err) {
      notify.error(getSupabaseErrorMessage(err))
    }
    advance(reminderId)
  }

  const handleSnooze = async (reminderId, snoozeUntil) => {
    try {
      await snoozeReminder(reminderId, snoozeUntil, { userId, businessId })
    } catch (err) {
      notify.error(getSupabaseErrorMessage(err))
    }
    advance(reminderId)
  }

  const handlePostpone = async (reminderId, postponedTo) => {
    try {
      await postponeReminder(reminderId, postponedTo, { userId, businessId })
    } catch (err) {
      notify.error(getSupabaseErrorMessage(err))
    }
    advance(reminderId)
  }

  return {
    // Cola completa: la UI apila hasta 3 tarjetas y resume el resto como "+N más".
    queue,
    currentReminder: queue.length > 0 ? queue[0] : null,
    total: done + queue.length,
    currentIndex: done,
    handleRegister,
    handleSnooze,
    handlePostpone,
  }
}
