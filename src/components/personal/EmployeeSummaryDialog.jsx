import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { format, parseISO, isValid } from 'date-fns'
import { es } from 'date-fns/locale'
import { Briefcase, Loader2, Zap } from 'lucide-react'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { FREQUENCY_LABELS } from '@/services/recurringTransactions'
import { getEmployeePayrollSummary } from '@/services/employeePayroll'
import { useCurrency } from '@/context/CurrencyContext'

export function EmployeeSummaryDialog({
  open,
  onOpenChange,
  contactId,
  userId,
  businessId,
  onRunPayment,
  canRunPayment,
  onConfigurePayroll,
}) {
  const { formatCurrency } = useCurrency()
  const { data, isLoading, isError } = useQuery({
    queryKey: ['employee-payroll-summary', contactId, businessId || userId],
    queryFn: () => getEmployeePayrollSummary({ contactId, userId, businessId }),
    enabled: open && !!contactId && !!userId && !!businessId,
  })

  const contact = data?.contact
  const p = contact?.profile || {}

  const monthEntries = Object.entries(data?.paidMonth || {})
  const yearEntries = Object.entries(data?.paidYear || {})

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] w-full max-w-[520px] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Briefcase className="h-4 w-4 text-primary" aria-hidden />
            Resumen de nómina
          </DialogTitle>
          <DialogDescription>
            {contact?.name || 'Empleado'} — pagos registrados y plantillas activas.
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <span className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 motion-safe:animate-spin" /> Cargando…</span>
        ) : isError ? (
          <p className="text-sm text-destructive">No se pudo cargar el resumen.</p>
        ) : (
          <div className="space-y-4 text-sm">
            {(p.job_title || p.department) && (
              <div className="flex flex-wrap gap-1.5">
                {p.job_title && <Badge variant="secondary">{p.job_title}</Badge>}
                {p.department && <Badge variant="outline">{p.department}</Badge>}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-lg border p-3">
                <div className="text-xs font-medium text-muted-foreground">Pagado este mes</div>
                {monthEntries.length ? monthEntries.map(([code, amt]) => (
                  <div key={code} className="mt-1 font-semibold text-destructive tabular-nums">
                    − {formatCurrency(amt, code)}
                  </div>
                )) : <p className="mt-1 text-muted-foreground">Sin pagos de nómina</p>}
              </div>
              <div className="rounded-lg border p-3">
                <div className="text-xs font-medium text-muted-foreground">Pagado este año</div>
                {yearEntries.length ? yearEntries.map(([code, amt]) => (
                  <div key={code} className="mt-1 font-semibold text-destructive tabular-nums">
                    − {formatCurrency(amt, code)}
                  </div>
                )) : <p className="mt-1 text-muted-foreground">Sin pagos de nómina</p>}
              </div>
            </div>

            <div>
              <div className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Plantillas</div>
              {!data?.templates?.length ? (
                <p className="text-muted-foreground">Sin sueldo recurrente. Configúralo en Finanzas.</p>
              ) : (
                <ul className="space-y-2">
                  {data.templates.map((t) => (
                    <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2">
                      <span className="min-w-0 font-medium">{t.description}</span>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline">{FREQUENCY_LABELS[t.frequency] || t.frequency}</Badge>
                        <span className="tabular-nums text-destructive">− {formatCurrency(t.amount, t.currency)}</span>
                        {t.is_active === false ? <Badge variant="outline">Pausada</Badge> : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <div className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Últimos pagos</div>
              {!data?.lastPayments?.length ? (
                <p className="text-muted-foreground">Aún no hay movimientos de nómina ligados a este empleado.</p>
              ) : (
                <ul className="divide-y rounded-md border">
                  {data.lastPayments.map((tx) => {
                    const d = parseISO(String(tx.date).slice(0, 10))
                    const label = isValid(d) ? format(d, 'PP', { locale: es }) : tx.date
                    return (
                      <li key={tx.id} className="flex items-center justify-between gap-2 px-3 py-2">
                        <span className="min-w-0 truncate text-muted-foreground">{label}</span>
                        <span className="shrink-0 font-medium text-destructive tabular-nums">
                          − {formatCurrency(tx.amount, tx.currency)}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </div>
        )}

        <DialogFooter className="flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Button variant="outline" className="w-full sm:w-auto" asChild>
            <Link to={`/finanzas?empleado=${contactId}&historial=1`} onClick={() => onOpenChange(false)}>
              Ver historial en Finanzas
            </Link>
          </Button>
          {canRunPayment && data?.templates?.some((t) => t.is_active !== false) ? (
            <Button
              type="button"
              className="w-full sm:w-auto"
              onClick={() => {
                const active = data.templates.find((t) => t.is_active !== false)
                if (active) onRunPayment?.(active.id)
              }}
            >
              <Zap className="mr-2 h-4 w-4" />
              Registrar pago ahora
            </Button>
          ) : null}
          <Button
            type="button"
            variant="secondary"
            className="w-full sm:w-auto"
            onClick={() => {
              onOpenChange(false)
              onConfigurePayroll?.(contactId)
            }}
          >
            Configurar sueldo
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}