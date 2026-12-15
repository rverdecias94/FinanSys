import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Briefcase, ArrowRight } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useCurrency } from '@/context/CurrencyContext'
import { getPayrollMonthSnapshot } from '@/services/employeePayroll'
import { isPayrollConfigured } from '@/utils/employeePayroll'

export function PayrollMonthCard({ userId, businessId, currency }) {
  const { formatCurrency } = useCurrency()
  const { data, isLoading } = useQuery({
    queryKey: ['payroll-month-snapshot', userId, businessId, currency],
    queryFn: () => getPayrollMonthSnapshot({ userId, businessId, currency }),
    enabled: !!userId && !!businessId && !!currency,
    staleTime: 60_000,
  })

  if (!userId || !businessId) return null
  // No parpadear: decidimos con los datos ya resueltos. Mientras carga no
  // mostramos una tarjeta que luego podría desaparecer.
  if (isLoading) return null
  // Solo mostrar si el negocio tiene nómina configurada o con datos este mes.
  if (!isPayrollConfigured(data)) return null

  return (
    <Card className="border-primary/15">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Briefcase className="h-4 w-4 text-primary" aria-hidden />
          Nómina este mes
        </CardTitle>
        <CardDescription className="text-xs sm:text-sm">
          Proyección según repetición activa vs pagado en Finanzas.{' '}
          <Link to="/cuenta/personal" className="font-medium text-primary underline-offset-2 hover:underline">
            Plantilla y Nómina
          </Link>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-muted-foreground">Proyectado (orientativo)</span>
          <span className="font-semibold tabular-nums text-destructive">
            − {formatCurrency(data?.projected || 0, currency)}
          </span>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-muted-foreground">Ya pagado en el mes</span>
          <span className="font-semibold tabular-nums text-destructive">
            − {formatCurrency(data?.paidTotal || 0, currency)}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          {data?.employeeCount || 0} empleado{(data?.employeeCount || 0) === 1 ? '' : 's'} ·{' '}
          {data?.activeTemplates || 0} plantilla{(data?.activeTemplates || 0) === 1 ? '' : 's'} activa
        </p>
        <Link
          to="/cuenta/personal"
          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          Gestionar plantilla
          <ArrowRight className="h-3 w-3" aria-hidden />
        </Link>
      </CardContent>
    </Card>
  )
}