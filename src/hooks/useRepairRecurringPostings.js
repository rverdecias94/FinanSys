import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSession } from '@/hooks/useSession'
import { useBusiness } from '@/context/BusinessContext'
import { usePermissions } from '@/context/PermissionContext'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { alignRecurringPostings } from '@/services/recurringTransactions'
import { alignResultMessage } from '@/utils/recurringPostingAlign'
import { notify } from '@/services/notifications'

/**
 * Una vez por sesión: si una plantilla de sueldo ya se corrigió (p. ej. USD → CUP)
 * pero los pagos generados no, los alinea y pide al panel que vuelva a leerlos.
 * El panel usa staleTime Infinity: sin invalidar, la gráfica se queda congelada.
 */
export function useRepairRecurringPostings() {
  const { session } = useSession()
  const { businessId, loading: businessLoading } = useBusiness()
  const { hasPermission, isOwner, loading: permissionsLoading } = usePermissions()
  const online = useOnlineStatus()
  const queryClient = useQueryClient()
  const ran = useRef(false)
  const userId = session?.user?.id
  const canEdit = isOwner || hasPermission('finanzas.edit')

  useEffect(() => {
    if (ran.current) return
    if (!online || businessLoading || permissionsLoading) return
    if (!userId || !businessId || !canEdit) return
    ran.current = true
    alignRecurringPostings({ userId, businessId, currencyOnly: true })
      .then((result) => {
        const message = alignResultMessage(result)
        if (!message) return
        queryClient.invalidateQueries({ queryKey: ['dashboard'] })
        queryClient.invalidateQueries({ queryKey: ['transactions'] })
        queryClient.invalidateQueries({ queryKey: ['filteredTotals'] })
        queryClient.invalidateQueries({ queryKey: ['balanceConfig'] })
        queryClient.invalidateQueries({ queryKey: ['accounts'] })
        queryClient.invalidateQueries({ queryKey: ['aging'] })
        notify.info(message)
      })
      .catch(() => {
        // La próxima edición de la plantilla vuelve a intentar el alineado.
      })
  }, [
    online,
    businessLoading,
    permissionsLoading,
    userId,
    businessId,
    canEdit,
    queryClient,
  ])
}
