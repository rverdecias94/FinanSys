/* eslint-disable react/prop-types */
import { useEffect, useState } from 'react'
import { Loader2, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ANNUAL_DISCOUNT_PCT, annualMonthlyEquivalent, planDisplayName, resolvePlanPrice } from '@/lib/plans'
import { PAYMENT_METHOD_LABEL } from '@/lib/paymentRequestMessage'

const PLAN_OPTIONS = ['premium', 'ultra']

/**
 * Formulario corto para pedir la renovación del plan vencido.
 * No llama a la API: entrega los datos a `onSubmit` (el padre hace la mutación).
 */
export function RenewalRequestDialog({
  open,
  onOpenChange,
  currentPlanId = 'premium',
  initialBillingCycle = 'monthly',
  pricing,
  defaultContactName = '',
  defaultContactPhone = '',
  submitting = false,
  onSubmit,
}) {
  const [form, setForm] = useState(() => ({
    planId: PLAN_OPTIONS.includes(currentPlanId) ? currentPlanId : 'premium',
    billingCycle: initialBillingCycle === 'annual' ? 'annual' : 'monthly',
    contactName: defaultContactName,
    contactPhone: defaultContactPhone,
    paymentMethod: 'transferencia',
  }))
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    setError('')
    setForm({
      planId: PLAN_OPTIONS.includes(currentPlanId) ? currentPlanId : 'premium',
      billingCycle: initialBillingCycle === 'annual' ? 'annual' : 'monthly',
      contactName: defaultContactName,
      contactPhone: defaultContactPhone,
      paymentMethod: 'transferencia',
    })
  }, [open, currentPlanId, initialBillingCycle, defaultContactName, defaultContactPhone])

  const row = pricing?.[form.planId] || {}
  const monthly = resolvePlanPrice(row, 'monthly', form.planId)
  const annual = resolvePlanPrice(row, 'annual', form.planId)
  const equiv = annualMonthlyEquivalent(monthly)

  const set = (key) => (value) => setForm((prev) => ({ ...prev, [key]: value }))

  const handleSubmit = (event) => {
    event?.preventDefault?.()
    const contactName = form.contactName.trim()
    const contactPhone = form.contactPhone.trim()
    if (!contactName) return setError('Indica tu nombre.')
    if (!contactPhone) return setError('Indica un teléfono o WhatsApp de contacto.')
    setError('')
    onSubmit?.({
      planId: form.planId,
      billingCycle: form.billingCycle,
      contactName,
      contactPhone,
      paymentMethod: form.paymentMethod,
      amount: form.billingCycle === 'annual' ? annual : monthly,
    })
  }

  const cycles = [
    { id: 'monthly', label: 'Mensual', price: monthly, suffix: '/mes', hint: null },
    {
      id: 'annual',
      label: 'Anual',
      price: annual,
      suffix: '/año',
      hint: `Ahorra ${ANNUAL_DISCOUNT_PCT}% · Equiv. $${equiv}/mes`,
    },
  ]

  return (
    <Dialog open={open} onOpenChange={(v) => !submitting && onOpenChange?.(v)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-[480px]">
        <form onSubmit={handleSubmit} noValidate>
          <DialogHeader>
            <DialogTitle>Solicitar renovación</DialogTitle>
            <DialogDescription>
              El administrador recibirá tu solicitud y te contactará para confirmar el pago. Al aprobarla se
              reactiva tu plan.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="renewal-plan">Plan</Label>
              <Select value={form.planId} onValueChange={set('planId')}>
                <SelectTrigger id="renewal-plan" className="h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PLAN_OPTIONS.map((id) => (
                    <SelectItem key={id} value={id}>
                      {planDisplayName(id)}
                      {id === currentPlanId ? ' (tu plan)' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-2">
              <Label>Ciclo de pago</Label>
              <div className="grid grid-cols-2 gap-2">
                {cycles.map((c) => {
                  const selected = form.billingCycle === c.id
                  return (
                    <button
                      type="button"
                      key={c.id}
                      onClick={() => set('billingCycle')(c.id)}
                      aria-pressed={selected}
                      className={`flex min-w-0 flex-col items-start gap-0.5 rounded-lg border p-3 text-left transition-colors ${selected ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:bg-accent'}`}
                    >
                      <span className="text-sm font-medium">{c.label}</span>
                      <span className="text-lg font-bold leading-none">
                        ${c.price}
                        <span className="text-xs font-normal text-muted-foreground"> {c.suffix}</span>
                      </span>
                      <span
                        className={`mt-1 text-xs leading-snug ${c.hint ? 'font-semibold text-success' : 'select-none text-transparent'}`}
                        aria-hidden={!c.hint}
                      >
                        {c.hint || '.'}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="renewal-name">Tu nombre</Label>
              <Input
                id="renewal-name"
                className="h-10"
                value={form.contactName}
                onChange={(e) => set('contactName')(e.target.value)}
                placeholder="Nombre y apellidos"
                autoComplete="name"
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="renewal-phone">Teléfono o WhatsApp</Label>
              <Input
                id="renewal-phone"
                className="h-10"
                type="tel"
                value={form.contactPhone}
                onChange={(e) => set('contactPhone')(e.target.value)}
                placeholder="+53..."
                autoComplete="tel"
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="renewal-method">Forma de pago</Label>
              <Select value={form.paymentMethod} onValueChange={set('paymentMethod')}>
                <SelectTrigger id="renewal-method" className="h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(PAYMENT_METHOD_LABEL).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {error && (
              <p role="alert" className="text-sm font-medium text-destructive">
                {error}
              </p>
            )}
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => onOpenChange?.(false)} disabled={submitting}>
              Cancelar
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
              Enviar solicitud
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export default RenewalRequestDialog
