import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSession } from '@/hooks/useSession'
import { useBusiness } from '@/context/BusinessContext'
import { usePermissions } from '@/context/PermissionContext'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'
import {
  listDueReminderTemplates,
  upsertReminderEvent,
  listActionableReminders,
  resolveReminder,
  snoozeReminder,
  postponeReminder,
  runRecurringNow,
  listUnreadAutoNotifications,
  markAutoNotificationsRead,
} from '@/services/recurringTransactions'

/**
 * Una vez por sesión: detecta plantillas recurrentes en modo "recordatorio"
 * vencidas hoy o antes, crea los eventos de recordatorio y expone el estado
 * para que RecurringReminderModal muestre uno a la vez.
 */
export function useRecurringReminders() {
  const { session } = useSession()
  const { businessId, loading: businessLoading } = useBusiness()
  const { hasPermission, isOwner, loading: permissionsLoading } = usePermissions()
  const online = useOnlineStatus()
  const queryClient = useQueryClient()
  const ranRef = useRef(false)

  const [queue, setQueue] = useState([])
  const [currentIdx, setCurrentIdx] = useState(0)

  const userId = session?.user?.id
  const canCreate = isOwner || hasPermission('finanzas.create')

  useEffect(() => {
    if (ranRef.current) return
    if (!online || businessLoading || permissionsLoading) return
    if (!userId || !businessId || !canCreate) return
    ranRef.current = true

    async function run() {
      try {
        const templates = await listDueReminderTemplates({ userId, businessId })
        for (const tpl of templates) {
          await upsertReminderEvent({
            userId,
            businessId,
            recurringId: tpl.id,
            dueDate: tpl.next_run,
          })
        }
        const actionable = await listActionableReminders({ userId, businessId })
        if (actionable.length > 0) {
          setQueue(actionable)
          setCurrentIdx(0)
        }
      } catch {
        // silencioso: no bloquear el login
      }

      // Notificaciones de registro automático (Fase 2 — cron)
      try {
        const autoNotifs = await listUnreadAutoNotifications({ userId, businessId })
        if (autoNotifs.length > 0) {
          if (autoNotifs.length === 1) {
            const n = autoNotifs[0]
            const amt = `${Number(n.amount).toLocaleString('es-CU', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ${n.currency}`
            notify.success(`Registrado automáticamente: ${n.description} · ${amt}`)
          } else {
            const names = autoNotifs.map((n) => n.description).join(', ')
            notify.success(`${autoNotifs.length} pagos registrados automáticamente: ${names}`)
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
  }, [online, businessLoading, permissionsLoading, userId, businessId, canCreate, queryClient])

  const advance = () => {
    setCurrentIdx((i) => {
      if (i + 1 >= queue.length) {
        setQueue([])
        return 0
      }
      return i + 1
    })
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
      const txId = await runRecurringNow(recurringId)
      await resolveReminder(reminderId, { userId, businessId })
      if (txId != null) {
        notify.success('Pago registrado')
      } else {
        notify.info('Ese movimiento ya estaba anotado.')
      }
      invalidateFinance()
    } catch (err) {
      notify.error(getSupabaseErrorMessage(err))
    }
    advance()
  }

  const handleSnooze = async (reminderId, snoozeUntil) => {
    try {
      await snoozeReminder(reminderId, snoozeUntil, { userId, businessId })
    } catch (err) {
      notify.error(getSupabaseErrorMessage(err))
    }
    advance()
  }

  const handlePostpone = async (reminderId, postponedTo) => {
    try {
      await postponeReminder(reminderId, postponedTo, { userId, businessId })
    } catch (err) {
      notify.error(getSupabaseErrorMessage(err))
    }
    advance()
  }

  return {
    currentReminder: queue.length > 0 ? queue[currentIdx] : null,
    total: queue.length,
    currentIndex: currentIdx,
    handleRegister,
    handleSnooze,
    handlePostpone,
  }
}
