import { useEffect } from 'react'
import { useSubscription } from '@/context/SubscriptionContext'
import { useBusiness } from '@/context/BusinessContext'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { planLabel } from '@/lib/plans'
import { createBusinessNotification } from '@/services/notificationsCenter'
import { buildPlanCycleNotification } from '@/utils/clientNotifications'

/**
 * Titular: deja en la campana el aviso de ciclo de pago (por vencer / gracia / bloqueado).
 * Una vez por día y estado (clave de idempotencia); respeta el switch `plan_cycle`.
 */
export function usePlanCycleNotification({ enabled = true } = {}) {
  const { paymentState, daysUntilDue, getPlanType } = useSubscription()
  const { isOwner, businessId } = useBusiness()
  const online = useOnlineStatus()
  const planName = planLabel(getPlanType?.()) || 'de pago'

  useEffect(() => {
    if (!enabled || !isOwner || !businessId || !online) return
    const n = buildPlanCycleNotification({ paymentState, daysUntilDue, planName })
    if (n) createBusinessNotification(n)
  }, [enabled, isOwner, businessId, online, paymentState, daysUntilDue, planName])
}
