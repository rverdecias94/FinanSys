/* eslint-disable react/prop-types */
import { useQuery } from '@tanstack/react-query'
import { Wallet } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { listAccountBalances } from '@/services/accounts'
import { useCurrency } from '@/context/CurrencyContext'
import { cn } from '@/lib/utils'

export function AccountBalancesCard({ userId, businessId, enabled = true }) {
  const { formatCurrency } = useCurrency()
  const query = useQuery({
    queryKey: ['accounts', 'balances', businessId || userId],
    queryFn: () => listAccountBalances({ userId, businessId }),
    enabled: enabled && !!userId && !!businessId,
    staleTime: 15_000,
  })

  const rows = query.data || []

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Wallet className="h-4 w-4 text-primary" />
          Dinero por cuenta
        </CardTitle>
        <CardDescription>
          Saldo cobrado en cada caja o banco (apertura + movimientos cobrados).
        </CardDescription>
      </CardHeader>
      <CardContent>
        {query.isLoading ? (
          <Skeleton className="h-16 w-full" />
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No hay cuentas activas. Ve a Cuenta → Monedas para crear una caja.
          </p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {rows.map((a) => {
              const bal = Number(a.balance) || 0
              return (
                <li
                  key={a.id}
                  className="flex min-h-[3.25rem] items-center justify-between gap-3 rounded-lg border px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{a.name}</p>
                    <p className="text-xs text-muted-foreground">{a.currency_code}</p>
                  </div>
                  <p
                    className={cn(
                      'shrink-0 text-sm font-semibold tabular-nums',
                      bal > 0 && 'text-success',
                      bal < 0 && 'text-destructive',
                    )}
                  >
                    {bal > 0 ? '+' : bal < 0 ? '−' : ''}
                    {formatCurrency(Math.abs(bal), a.currency_code)}
                  </p>
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
