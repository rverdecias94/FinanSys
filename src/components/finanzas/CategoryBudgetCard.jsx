import PropTypes from 'prop-types'
import { Link } from 'react-router-dom'
import { AlertTriangle, Target, SlidersHorizontal } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { PermissionGuard } from '@/components/common/PermissionGuard'

export function CategoryBudgetCard({ budgets = [], formatCurrency }) {
  // Solo aparece si hay límites configurados (y activos) para el mes en curso.
  // `budgets` llega undefined mientras carga la consulta: se trata como lista vacía.
  if (!budgets.length) return null

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2 text-sm font-medium">
            <Target className="h-4 w-4" />
            Límites mensuales
          </CardTitle>
          <PermissionGuard permission="config.view">
            <Link
              to="/cuenta/negocio#limites-mensuales"
              className="inline-flex shrink-0 items-center gap-1 rounded text-xs font-medium text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Gestionar
            </Link>
          </PermissionGuard>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {budgets.map((budget) => (
          <div key={`${budget.category}-${budget.currency_code}`} className="space-y-1.5">
            <div className="flex items-start justify-between gap-3 text-sm">
              <span className="min-w-0 break-words font-medium">{budget.category}</span>
              <span className={budget.exceeded ? 'shrink-0 font-semibold text-destructive' : 'shrink-0 text-muted-foreground'}>
                {formatCurrency(budget.spentAmount, budget.currency_code)} / {formatCurrency(budget.amount, budget.currency_code)}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div
                className={`h-full rounded-full ${budget.exceeded ? 'bg-destructive' : 'bg-primary'}`}
                style={{ width: `${Math.min(Math.max(budget.percentage, 0), 100)}%` }}
              />
            </div>
            {budget.exceeded ? (
              <p className="flex items-center gap-1 text-xs text-destructive">
                <AlertTriangle className="h-3.5 w-3.5" />
                Excede el límite en {formatCurrency(Math.abs(budget.remainingAmount), budget.currency_code)}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                Disponible: {formatCurrency(budget.remainingAmount, budget.currency_code)}
              </p>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  )
}

CategoryBudgetCard.propTypes = {
  budgets: PropTypes.arrayOf(PropTypes.shape({
    category: PropTypes.string.isRequired,
    currency_code: PropTypes.string.isRequired,
    amount: PropTypes.number.isRequired,
    spentAmount: PropTypes.number.isRequired,
    exceeded: PropTypes.bool.isRequired,
    percentage: PropTypes.number.isRequired,
    remainingAmount: PropTypes.number.isRequired,
  })),
  formatCurrency: PropTypes.func.isRequired,
}
