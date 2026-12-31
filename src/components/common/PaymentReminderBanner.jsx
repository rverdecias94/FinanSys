import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, Clock } from 'lucide-react'
import { useSubscription } from '@/context/SubscriptionContext'
import { useBusiness } from '@/context/BusinessContext'
import { planLabel } from '@/lib/plans'

// Banner global de aviso de pago (Fase 2). Patrón de OfflineBanner: usa tokens de
// color (--warning / --destructive) → respeta modo claro/oscuro. Mobile-first:
// flex-wrap para que el botón baje en móvil sin desbordar, icono que no se encoge.
// Solo lo ve el propietario y solo en estados due_soon (ámbar) y grace (rojo).
function formatDate(value) {
  try {
    return new Date(value).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })
  } catch {
    return ''
  }
}

export function PaymentReminderBanner() {
  const { paymentState, daysUntilDue, nextPaymentDate, graceUntil, getPlanType } = useSubscription()
  const { isOwner } = useBusiness()
  const navigate = useNavigate()

  const graceDaysLeft = useMemo(() => {
    if (!graceUntil) return 0
    return Math.max(0, Math.ceil((new Date(graceUntil).getTime() - Date.now()) / 86400000))
  }, [graceUntil])

  if (!isOwner) return null
  if (paymentState !== 'due_soon' && paymentState !== 'grace') return null

  const isGrace = paymentState === 'grace'
  const days = Math.max(0, Number(daysUntilDue) || 0)
  const planName = planLabel(getPlanType?.()) || 'de pago'

  // due_soon: fondo ámbar sólido #ffc468 con texto oscuro fijo (no `text-foreground`,
  // que en modo oscuro se aclararía y quedaría ilegible sobre el ámbar claro).
  const tone = isGrace
    ? { wrap: 'border-destructive/40 bg-destructive/15 text-foreground', icon: 'text-destructive', btn: 'bg-foreground text-background' }
    : { wrap: 'border-amber-600/40 bg-[#ffc468] text-amber-950', icon: 'text-amber-900', btn: 'bg-amber-950 text-amber-50' }

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 border-b px-3 py-2 text-center text-xs font-medium sm:text-sm ${tone.wrap}`}
    >
      {isGrace ? (
        <AlertTriangle className={`h-4 w-4 shrink-0 ${tone.icon}`} aria-hidden="true" />
      ) : (
        <Clock className={`h-4 w-4 shrink-0 ${tone.icon}`} aria-hidden="true" />
      )}
      <span>
        {isGrace
          ? `Pago vencido · regulariza para no perder ${planName}${
              graceDaysLeft > 0 ? ` (se bloqueará en ${graceDaysLeft} ${graceDaysLeft === 1 ? 'día' : 'días'})` : ''
            }`
          : `Tu plan ${planName} vence el ${formatDate(nextPaymentDate)}${
              days > 0 ? ` (en ${days} ${days === 1 ? 'día' : 'días'})` : ' (hoy)'
            }`}
      </span>
      <button
        type="button"
        onClick={() => navigate('/cuenta/plan')}
        className={`shrink-0 rounded-md px-3 py-1 text-xs font-semibold transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background ${tone.btn}`}
      >
        Renovar
      </button>
    </div>
  )
}
