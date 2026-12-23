import { todayLocalIso } from '@/utils/dailyFxReminder'
import { notificationActionUrl } from '@/utils/notificationDeepLinks'

/**
 * Textos y claves de idempotencia de los avisos que se detectan en el cliente.
 * La clave (`dedupeKey`) garantiza un solo aviso por hecho, aunque el cliente lo reintente
 * o lo detecten varias pestañas/dispositivos.
 */

/** Aviso del ciclo de pago del plan. Devuelve null si el estado no requiere aviso. */
export function buildPlanCycleNotification({ paymentState, daysUntilDue, planName = 'de pago', today = todayLocalIso() } = {}) {
  const days = Math.max(0, Number(daysUntilDue) || 0)
  if (paymentState === 'due_soon') {
    return {
      type: 'plan_cycle',
      severity: 'warning',
      title: days > 0 ? `Tu plan ${planName} vence en ${days} ${days === 1 ? 'día' : 'días'}` : `Tu plan ${planName} vence hoy`,
      body: 'Renueva a tiempo para no perder tus funciones.',
      actionUrl: notificationActionUrl('plan_cycle'),
      dedupeKey: `plan_cycle:due_soon:${today}`,
      requiredPermission: 'config.view',
    }
  }
  if (paymentState === 'grace') {
    return {
      type: 'plan_cycle',
      severity: 'critical',
      title: 'Pago vencido: estás en período de gracia',
      body: `Regulariza el pago para no perder el plan ${planName}.`,
      actionUrl: notificationActionUrl('plan_cycle'),
      dedupeKey: `plan_cycle:grace:${today}`,
      requiredPermission: 'config.view',
    }
  }
  if (paymentState === 'blocked') {
    return {
      type: 'plan_cycle',
      severity: 'critical',
      title: 'Tu plan fue bloqueado por falta de pago',
      body: 'Renueva para recuperar el acceso completo.',
      actionUrl: notificationActionUrl('plan_cycle'),
      dedupeKey: `plan_cycle:blocked:${today}`,
      requiredPermission: 'config.view',
    }
  }
  return null
}

/** Aviso al titular cuando un pago recurrente en modo recordatorio ya toca. */
export function buildRecurringDueNotification(reminder) {
  if (!reminder?.id) return null
  const rec = reminder.recurring || {}
  const amount =
    rec.amount != null
      ? `${Number(rec.amount).toLocaleString('es-CU', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ${rec.currency || ''}`.trim()
      : ''
  return {
    type: 'recurring_due',
    severity: 'warning',
    title: `Pago por registrar: ${rec.description || 'pago recurrente'}`,
    body: [rec.contact?.name, amount].filter(Boolean).join(' · ') || null,
    actionUrl: notificationActionUrl('recurring_due'),
    // Un aviso por recordatorio y vencimiento; aplazarlo no genera otro.
    dedupeKey: `recurring_due:${reminder.id}:${reminder.due_date || ''}`,
    requiredPermission: 'finanzas.view',
  }
}
