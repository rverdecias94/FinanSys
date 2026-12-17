/* eslint-disable react/prop-types */
import { Layers } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'

/**
 * F4 — Resultado por sección (etiqueta de reporte): ingresos, gastos y neto POR MONEDA.
 * Presentacional: recibe los grupos de `aggregateBySection`. `actions` = menú de exportación.
 */
export function SectionBreakdownCard({ groups = [], loading = false, formatCurrency, description, actions = null }) {
  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <CardTitle className="flex items-center gap-2 text-base sm:text-lg">
            <Layers className="h-5 w-5 shrink-0 text-primary" aria-hidden />
            Resultado por sección
          </CardTitle>
          <CardDescription className="text-xs sm:text-sm">
            {description || 'Ingresos, gastos y neto de cada sección, por moneda.'}
          </CardDescription>
        </div>
        {actions}
      </CardHeader>
      <CardContent className="pt-0">
        {loading ? (
          <div className="space-y-3" role="status" aria-label="Cargando secciones">
            <Skeleton className="h-24 w-full rounded-lg" />
            <Skeleton className="h-24 w-full rounded-lg" />
          </div>
        ) : groups.length === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">No hay movimientos en el período seleccionado.</p>
        ) : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {groups.map((g) => (
              <section key={g.key || 'sin-seccion'} aria-label={g.name} className="min-w-0 rounded-lg border p-3 sm:p-4">
                <div className="mb-2 flex min-w-0 items-center gap-2">
                  <h3 className="min-w-0 truncate text-sm font-semibold">{g.name}</h3>
                  {g.inactive && g.key && <Badge variant="outline" className="shrink-0">Desactivada</Badge>}
                </div>
                {g.rows.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Sin movimientos en el período.</p>
                ) : (
                  <div className="space-y-3">
                    {g.rows.map((r) => {
                      const tone = r.net > 0 ? 'text-success' : r.net < 0 ? 'text-destructive' : ''
                      return (
                        <div key={r.currency} className="min-w-0 space-y-1 border-t pt-2 first:border-t-0 first:pt-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-muted-foreground">{r.currency}</span>
                            <span className={`text-base font-bold tabular-nums ${tone}`}>
                              {r.net > 0 ? '+' : r.net < 0 ? '−' : ''}{formatCurrency(Math.abs(r.net), r.currency)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-sm">
                            <span className="text-muted-foreground">Ingresos</span>
                            <span className="tabular-nums text-success">+ {formatCurrency(r.income, r.currency)}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-sm">
                            <span className="text-muted-foreground">Gastos</span>
                            <span className="tabular-nums text-destructive">− {formatCurrency(r.expense, r.currency)}</span>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
