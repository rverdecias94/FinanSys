import { useState } from 'react'
import { AlertTriangle, ArrowDownCircle, Clock, LogOut, Loader2, MessageCircle, Send } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import BrandLogo from '@/components/BrandLogo'
import { supabase } from '@/config/supabase'
import { useSession } from '@/hooks/useSession'
import { useSubscription } from '@/context/SubscriptionContext'
import { useBusiness } from '@/context/BusinessContext'
import { useAccountStatus } from '@/hooks/useAccountStatus'
import {
  cancelMyPendingPlanChangeRequest,
  getPaymentContact,
  getPendingPlanRequest,
  requestPlanChange,
} from '@/services/planRequests'
import { isSystemAdmin } from '@/services/permissions'
import { getBusinessSettings } from '@/services/businessSettings'
import { DowngradeToFreeDialog } from '@/components/config/DowngradeToFreeDialog'
import { RenewalRequestDialog } from '@/components/billing/RenewalRequestDialog'
import { isPaidPlanId, planDisplayName } from '@/lib/plans'
import {
  BILLING_CYCLE_LABEL,
  buildPaymentRequestMessage,
  buildWhatsappUrl,
  formatUsd,
} from '@/lib/paymentRequestMessage'

function formatDate(value) {
  if (!value) return ''
  try {
    return new Date(value).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })
  } catch {
    return ''
  }
}

/**
 * Ruta auxiliar (sin sidebar): plan de pago vencido / cuenta suspendida.
 * El usuario autenticado NO entra al panel hasta regularizar o bajar a Inicial.
 */
export default function PagoAtrasado() {
  const navigate = useNavigate()
  const { session, loading: sessionLoading } = useSession()
  const { paymentState, refreshSubscription, loading: subLoading, subscription, pricing } = useSubscription()
  const { isOwner, businessId } = useBusiness()
  const accountStatus = useAccountStatus()
  const queryClient = useQueryClient()
  const [downgradeOpen, setDowngradeOpen] = useState(false)
  const [requestOpen, setRequestOpen] = useState(false)

  const userId = session?.user?.id
  const ownerBusinessId = businessId || userId
  const canRequest = !!session && isOwner !== false && !!ownerBusinessId
  const pendingKey = ['pago-atrasado', 'pending-request', ownerBusinessId]

  const { data: pendingRequest, isLoading: pendingLoading } = useQuery({
    queryKey: pendingKey,
    queryFn: () => getPendingPlanRequest(ownerBusinessId),
    enabled: canRequest,
    retry: false,
  })

  const { data: paymentContact } = useQuery({
    queryKey: ['payment-contact'],
    queryFn: getPaymentContact,
    enabled: canRequest,
    staleTime: 10 * 60 * 1000,
    retry: false,
  })

  const { data: settings } = useQuery({
    queryKey: ['configuracion', 'general-settings', ownerBusinessId],
    queryFn: () => getBusinessSettings(userId, businessId),
    enabled: canRequest,
    staleTime: 60 * 1000,
    retry: false,
  })

  const requestMutation = useMutation({
    mutationFn: (values) =>
      requestPlanChange({
        targetPlanId: values.planId,
        billingCycle: values.billingCycle,
        contactName: values.contactName,
        contactPhone: values.contactPhone,
        paymentMethod: values.paymentMethod,
      }),
    onSuccess: async () => {
      setRequestOpen(false)
      await queryClient.invalidateQueries({ queryKey: pendingKey })
      toast.success('Solicitud enviada', {
        description: 'El administrador ya la ve en su panel. También puedes avisarle por WhatsApp.',
      })
    },
    onError: (error) => {
      toast.error('No se pudo enviar la solicitud', { description: error?.message })
    },
  })

  const cancelMutation = useMutation({
    mutationFn: cancelMyPendingPlanChangeRequest,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: pendingKey })
      toast.success('Solicitud cancelada')
    },
    onError: (error) => {
      toast.error('No se pudo cancelar la solicitud', { description: error?.message })
    },
  })

  const { data: isAdmin, isLoading: adminLoading } = useQuery({
    queryKey: ['isSystemAdmin'],
    queryFn: isSystemAdmin,
    enabled: !!session,
    staleTime: 5 * 60 * 1000,
    retry: false,
  })

  const handleLogout = async () => {
    await supabase.auth.signOut({ scope: 'local' })
    navigate('/login', { replace: true })
  }

  // Si ya no está bloqueado (p. ej. admin registró pago), volver al panel.
  const accountBlocked = accountStatus === 'suspended' || accountStatus === 'deleted'
  const paymentBlocked = paymentState === 'blocked'
  const stillBlocked = accountBlocked || paymentBlocked

  if (!sessionLoading && !session) {
    navigate('/login', { replace: true })
    return null
  }

  if (isAdmin) {
    navigate('/', { replace: true })
    return null
  }

  if (!sessionLoading && !subLoading && !adminLoading && session && !stillBlocked) {
    navigate('/', { replace: true })
    return null
  }

  if (sessionLoading || subLoading || adminLoading || !session) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" aria-hidden="true" />
      </div>
    )
  }

  let title = 'Acceso no disponible'
  let desc = 'Contacta al administrador.'
  let mode = 'owner'

  if (accountBlocked) {
    mode = 'account'
    title = accountStatus === 'deleted' ? 'Cuenta eliminada' : 'Cuenta suspendida'
    desc = 'Un administrador suspendió el acceso a esta cuenta. Contáctalo para más información.'
  } else if (!isOwner) {
    mode = 'member'
    title = 'Pago del negocio pendiente'
    desc = `El plan de pago del negocio venció y el periodo de gracia terminó. Pide al propietario o al administrador que regularice el pago para restaurar el acceso del equipo.`
  } else {
    mode = 'owner'
    title = 'Tu plan de pago ha vencido'
    desc = `No registramos el pago a tiempo y el periodo de gracia terminó. Para continuar con ${planDisplayName('premium')} o ${planDisplayName('ultra')}, envía una solicitud de pago al administrador. También puedes pasar al ${planDisplayName('free')} y seguir con las funciones básicas (algunos datos quedarán limitados).`
  }

  const currentPlanId = isPaidPlanId(subscription?.plan_id) ? subscription.plan_id : 'premium'
  const company = settings?.company || {}
  const businessName = String(company.tradeName || company.legalName || '').trim()

  const whatsappUrl = pendingRequest
    ? buildWhatsappUrl(
        buildPaymentRequestMessage({
          businessName,
          planId: pendingRequest.requested_plan_id,
          billingCycle: pendingRequest.billing_cycle,
          amount: pendingRequest.requested_amount,
          paymentMethod: pendingRequest.payment_method,
          contactName: pendingRequest.contact_name,
          contactPhone: pendingRequest.contact_phone,
          requestId: pendingRequest.id,
          isRenewal: pendingRequest.requested_plan_id === pendingRequest.current_plan_id,
        }),
        paymentContact?.whatsapp
      )
    : null

  const pendingSummary = pendingRequest
    ? [
        planDisplayName(pendingRequest.requested_plan_id),
        BILLING_CYCLE_LABEL[pendingRequest.billing_cycle],
        formatUsd(pendingRequest.requested_amount),
      ]
        .filter(Boolean)
        .join(' · ')
    : ''

  return (
    <>
      {!downgradeOpen && (
        <div className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-10">
          <div className="mb-8">
            <BrandLogo className="h-10 w-auto object-contain" />
          </div>
          <div className="w-full max-w-md rounded-lg border bg-card p-6 text-center shadow-lg sm:p-8">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10">
              <AlertTriangle className="h-6 w-6 text-destructive" aria-hidden="true" />
            </div>
            <h1 className="text-lg font-semibold text-foreground sm:text-xl">{title}</h1>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{desc}</p>

            {mode === 'owner' && pendingRequest && (
              <div
                className="mt-6 rounded-lg border border-warning/40 bg-warning/10 p-4 text-left"
                data-testid="pending-payment-request"
              >
                <div className="flex items-start gap-3">
                  <Clock className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground">Solicitud de pago enviada</p>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                      {formatDate(pendingRequest.created_at)
                        ? `El ${formatDate(pendingRequest.created_at)}. `
                        : ''}
                      Pendiente de revisión por el administrador.
                    </p>
                    {pendingSummary && (
                      <p className="mt-1 break-words text-sm font-medium text-foreground">{pendingSummary}</p>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className="mt-6 flex flex-col gap-2">
              {mode === 'owner' && pendingLoading && (
                <div className="flex h-11 items-center justify-center" aria-hidden="true">
                  <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                </div>
              )}
              {mode === 'owner' && !pendingLoading && !pendingRequest && (
                <Button onClick={() => setRequestOpen(true)} className="h-11 w-full">
                  <Send className="mr-2 h-4 w-4" />
                  Solicitar renovación
                </Button>
              )}
              {mode === 'owner' && pendingRequest && whatsappUrl && (
                <Button asChild className="w-full">
                  <a href={whatsappUrl} target="_blank" rel="noopener noreferrer">
                    <MessageCircle className="mr-2 h-4 w-4" />
                    Enviar por WhatsApp
                  </a>
                </Button>
              )}
              {mode === 'owner' && (
                <Button variant="outline" onClick={() => setDowngradeOpen(true)} className="h-11 w-full">
                  <ArrowDownCircle className="mr-2 h-4 w-4" />
                  Cambiar a {planDisplayName('free')}
                </Button>
              )}
              <Button variant="outline" onClick={handleLogout} className="w-full">
                <LogOut className="mr-2 h-4 w-4" />
                Cerrar sesión
              </Button>
              {mode === 'owner' && pendingRequest && (
                <Button
                  variant="ghost"
                  onClick={() => cancelMutation.mutate()}
                  loading={cancelMutation.isPending}
                  className="h-10 w-full text-muted-foreground"
                >
                  Cancelar solicitud
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {mode === 'owner' && (
        <RenewalRequestDialog
          open={requestOpen}
          onOpenChange={setRequestOpen}
          currentPlanId={currentPlanId}
          initialBillingCycle={subscription?.billing_cycle}
          pricing={pricing}
          submitting={requestMutation.isPending}
          onSubmit={(values) => requestMutation.mutate(values)}
        />
      )}

      {mode === 'owner' && downgradeOpen && (
        <DowngradeToFreeDialog
          open={downgradeOpen}
          onOpenChange={setDowngradeOpen}
          onSuccess={async () => {
            setDowngradeOpen(false)
            await refreshSubscription()
            navigate('/', { replace: true })
          }}
        />
      )}
    </>
  )
}
