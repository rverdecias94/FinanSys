import { Link } from 'react-router-dom'
import { format, parseISO, addDays, isValid } from 'date-fns'
import { es } from 'date-fns/locale'
import { AlertTriangle, CalendarClock } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { todayLocalIso } from '@/utils/dailyFxReminder'
import { isNominaCategory } from '@/utils/payrollCategory'
import { effectiveNextRunForDisplay } from '@/utils/recurringSchedule'

export function PersonalPayrollAlerts({
  employees = [],
  recurringItems = [],
  payrollByContact = {},
}) {
  const withoutTemplate = employees.filter((e) => {
    const pay = payrollByContact[String(e.id)]
    return !pay?.active && !pay?.paused
  })

  const today = todayLocalIso()
  const soonLimit = format(addDays(parseISO(today), 3), 'yyyy-MM-dd')

  const upcoming = (recurringItems || [])
    .filter((r) => r.is_active !== false && isNominaCategory(r.category, r.notes))
    .map((r) => {
      const next = effectiveNextRunForDisplay(r) || String(r.next_run || '').slice(0, 10)
      return { ...r, displayNext: next }
    })
    .filter((r) => r.displayNext && r.displayNext >= today && r.displayNext <= soonLimit)

  if (!withoutTemplate.length && !upcoming.length) return null

  return (
    <Card className="border-warning/30 bg-warning/5">
      <CardContent className="space-y-3 pt-4 text-sm">
        {withoutTemplate.length > 0 && (
          <div className="flex gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
            <div>
              <p className="font-medium">Empleados sin plantilla de sueldo</p>
              <p className="text-muted-foreground">
                {withoutTemplate.slice(0, 4).map((e) => e.name).join(' · ')}
                {withoutTemplate.length > 4 ? ` y ${withoutTemplate.length - 4} más` : ''}.
                {' '}
                <Link to="/finanzas#repeticiones-finanzas" className="text-primary underline-offset-2 hover:underline">
                  Crear en Repeticiones
                </Link>
              </p>
            </div>
          </div>
        )}
        {upcoming.length > 0 && (
          <div className="flex gap-2">
            <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
            <div>
              <p className="font-medium">Próximos pagos (3 días)</p>
              <ul className="mt-1 space-y-0.5 text-muted-foreground">
                {upcoming.map((r) => {
                  const d = parseISO(r.displayNext)
                  const label = isValid(d) ? format(d, 'PPP', { locale: es }) : r.displayNext
                  return (
                    <li key={r.id}>
                      {r.description} — {label}
                    </li>
                  )
                })}
              </ul>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}