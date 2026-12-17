/* eslint-disable react/prop-types */
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeftRight, Banknote, CreditCard, Wallet } from 'lucide-react'
import { balancesByKind, groupAccounts } from '@/utils/accountBalances'
import { format } from 'date-fns'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { listAccountBalancesWithTransfers, listAccountTransfers, voidAccountTransfer } from '@/services/accounts'
import { useCurrency } from '@/context/CurrencyContext'
import { cn } from '@/lib/utils'
import { TransferModal } from './TransferModal'
import { toast } from 'sonner'
import { getSupabaseErrorMessage } from '@/services/notifications'

export const OPEN_TRANSFER_EVENT = 'gestia:open-account-transfer'

/** Importe con signo y color (verde +, rojo −), ± además del color por accesibilidad. */
function SignedAmount({ value, currency, formatCurrency, className }) {
  return (
    <span
      className={cn(
        'shrink-0 text-sm font-semibold tabular-nums',
        value > 0 && 'text-success',
        value < 0 && 'text-destructive',
        className,
      )}
    >
      {value > 0 ? '+' : value < 0 ? '−' : ''}
      {formatCurrency(Math.abs(value), currency)}
    </span>
  )
}

export function AccountBalancesCard({ userId, businessId, enabled = true, canCreate = false }) {
  const { formatCurrency } = useCurrency()
  const qc = useQueryClient()
  const [transferOpen, setTransferOpen] = useState(false)
  const [voidTarget, setVoidTarget] = useState(null) // { id, amount, currency_code }

  // Atajo desde el encabezado de Finanzas (u otro sitio): abre el mismo modal de transferencia.
  useEffect(() => {
    if (!canCreate) return undefined
    const open = () => setTransferOpen(true)
    window.addEventListener(OPEN_TRANSFER_EVENT, open)
    return () => window.removeEventListener(OPEN_TRANSFER_EVENT, open)
  }, [canCreate])

  const key = businessId || userId

  const balancesQuery = useQuery({
    queryKey: ['accounts', 'balances', key],
    queryFn: () => listAccountBalancesWithTransfers({ userId, businessId }),
    enabled: enabled && !!userId && !!businessId,
    staleTime: 15_000,
  })

  const transfersQuery = useQuery({
    queryKey: ['account-transfers', key],
    queryFn: () => listAccountTransfers({ userId, businessId }),
    enabled: enabled && !!userId && !!businessId,
    staleTime: 15_000,
  })

  const voidMutation = useMutation({
    mutationFn: (id) => voidAccountTransfer(id, userId, businessId),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['accounts'] })
      qc.invalidateQueries({ queryKey: ['account-transfers'] })
      setVoidTarget(null)
      toast.success(data?.idempotent ? 'Ya estaba anulada.' : 'Transferencia anulada.')
    },
    onError: (err) => toast.error(getSupabaseErrorMessage(err)),
  })

  const rows = balancesQuery.data || []
  const entries = groupAccounts(rows)
  const transfers = (transfersQuery.data || []).filter((t) => t.status === 'posted').slice(0, 10)

  return (
    <>
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Wallet className="h-4 w-4 text-primary" />
              Dinero por cuenta
            </CardTitle>
            {canCreate && (
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5 px-3 text-xs"
                onClick={() => setTransferOpen(true)}
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                Transferir
              </Button>
            )}
          </div>
          <CardDescription>
            Saldo cobrado en cada caja o banco (apertura + movimientos + transferencias).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {balancesQuery.isLoading ? (
            <Skeleton className="h-16 w-full" />
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No hay cuentas activas. Ve a Cuenta → Monedas para crear una caja.
            </p>
          ) : (
            <>
            {/* Disponible por moneda: cuánto hay en efectivo y cuánto en banco/transferencia. */}
            <div className="grid gap-2 sm:grid-cols-2">
              {balancesByKind(rows).map((k) => (
                <div key={k.currency} className="space-y-2 rounded-xl border bg-muted/30 p-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-sm font-semibold">Disponible {k.currency}</span>
                    <span className="text-lg font-extrabold tabular-nums">{formatCurrency(k.total, k.currency)}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <div className="rounded-lg bg-background px-2.5 py-1.5">
                      <p className="flex items-center gap-1 text-xs text-muted-foreground"><Banknote className="h-3.5 w-3.5" aria-hidden="true" />Efectivo</p>
                      <p className="font-bold tabular-nums">{formatCurrency(k.cash, k.currency)}</p>
                    </div>
                    <div className="rounded-lg bg-background px-2.5 py-1.5">
                      <p className="flex items-center gap-1 text-xs text-muted-foreground"><CreditCard className="h-3.5 w-3.5" aria-hidden="true" />Transferencia</p>
                      <p className="font-bold tabular-nums">{formatCurrency(k.bank, k.currency)}</p>
                    </div>
                  </div>
                  {canCreate && (
                    <Button
                      type="button" variant="outline" size="sm"
                      className="h-9 w-full gap-1.5 text-xs"
                      onClick={() => setTransferOpen(true)}
                    >
                      <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
                      Mover dinero entre cajas
                    </Button>
                  )}
                </div>
              ))}
            </div>
            <ul className="grid gap-2 sm:grid-cols-2">
              {entries.map((e) => {
                if (!e.grouped) {
                  const a = e.accounts[0]
                  const bal = Number(a.balance) || 0
                  return (
                    <li
                      key={e.key}
                      className="flex min-h-[3.25rem] items-center justify-between gap-3 rounded-lg border px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{a.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {a.currency_code} · {a.type === 'bank' ? 'Transferencia' : 'Efectivo'}
                        </p>
                      </div>
                      <SignedAmount value={bal} currency={a.currency_code} formatCurrency={formatCurrency} />
                    </li>
                  )
                }
                // Caja con varias monedas: un chip por moneda (nunca se suman monedas distintas).
                return (
                  <li key={e.key} className="min-h-[3.25rem] min-w-0 rounded-lg border px-3 py-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="truncate text-sm font-medium">{e.name}</p>
                      <p className="shrink-0 text-xs text-muted-foreground">
                        {e.accounts.length} {e.accounts.length === 1 ? 'cuenta' : 'cuentas'}
                      </p>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {e.byCurrency.map((c) => (
                        <span
                          key={c.currency}
                          title={`Efectivo ${formatCurrency(c.cash, c.currency)} · Transferencia ${formatCurrency(c.bank, c.currency)}`}
                          className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-muted/60 px-2 py-1 text-xs"
                        >
                          <span className="font-semibold text-muted-foreground">{c.currency}</span>
                          <SignedAmount value={c.balance} currency={c.currency} formatCurrency={formatCurrency} className="text-xs" />
                        </span>
                      ))}
                    </div>
                  </li>
                )
              })}
            </ul>
            </>
          )}

          {/* Historial de transferencias recientes */}
          {transfers.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-medium text-muted-foreground uppercase tracking-wide">
                Transferencias recientes
              </p>
              <ul className="space-y-1">
                {transfers.map((t) => {
                  const fromAcc = rows.find((a) => a.id === t.from_account_id)
                  const toAcc = rows.find((a) => a.id === t.to_account_id)
                  return (
                    <li
                      key={t.id}
                      className="flex items-center justify-between gap-2 rounded-md bg-muted/50 px-2.5 py-1.5 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="truncate font-medium">
                          {fromAcc?.name ?? '—'} → {toAcc?.name ?? '—'}
                        </span>
                        <span className="ml-1.5 text-muted-foreground">
                          {t.date ? format(new Date(t.date), 'dd/MM') : ''}
                        </span>
                        {t.note && (
                          <span className="ml-1.5 italic text-muted-foreground">· {t.note}</span>
                        )}
                      </div>
                      <span className="shrink-0 font-semibold tabular-nums">
                        {formatCurrency(Number(t.amount), t.currency_code)}
                      </span>
                      {canCreate && (
                        <button
                          type="button"
                          onClick={() =>
                            setVoidTarget({ id: t.id, amount: t.amount, currency_code: t.currency_code })
                          }
                          className="ml-1 shrink-0 text-muted-foreground hover:text-destructive"
                          title="Anular transferencia"
                        >
                          ×
                        </button>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Modal de nueva transferencia */}
      <TransferModal
        open={transferOpen}
        onOpenChange={setTransferOpen}
        accounts={rows}
        userId={userId}
        businessId={businessId}
      />

      {/* Confirmar anulación */}
      <ConfirmDialog
        open={!!voidTarget}
        onOpenChange={(v) => { if (!v) setVoidTarget(null) }}
        title="¿Anular transferencia?"
        description={
          voidTarget
            ? `Los saldos de las cuentas involucradas volverán a su estado anterior. Monto: ${formatCurrency(Number(voidTarget.amount), voidTarget.currency_code)}.`
            : ''
        }
        confirmText="Anular"
        tone="destructive"
        loading={voidMutation.isPending}
        onConfirm={() => voidMutation.mutate(voidTarget?.id)}
      />
    </>
  )
}
