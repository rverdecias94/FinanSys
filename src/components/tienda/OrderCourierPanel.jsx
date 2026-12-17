import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDownToLine, ArrowUpFromLine } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getSupabaseErrorMessage, notify } from '@/services/notifications'
import {
  listOrderCourierMoves, listStoreAccounts, payOrderCourier, registerOrderCourierIn,
} from '@/services/store'
import {
  canRegisterCourier, courierAccountOptions, courierSummary, parseCourierAmount, suggestedCourierAmount,
} from '@/utils/orderCourier'
import { formatCatalogPrice } from '@/utils/publicCatalog'

const ACTIONS = {
  in: {
    title: 'Registrar mensajería cobrada',
    description: 'El envío que le cobraste al cliente entra en la caja que elijas.',
    confirm: 'Registrar cobro',
    send: registerOrderCourierIn,
  },
  out: {
    title: 'Pagar al mensajero',
    description: 'Lo que le entregas al mensajero sale de la caja que elijas.',
    confirm: 'Registrar pago',
    send: payOrderCourier,
  },
}

/**
 * Mensajería «de paso» de un pedido aceptado con envío. El dinero entra y sale de la caja para que
 * cuadre, pero NO cuenta como ingreso ni gasto del negocio (ni en ventas, reportes o secciones).
 */
export default function OrderCourierPanel({ order, businessId }) {
  const queryClient = useQueryClient()
  const [action, setAction] = useState(null) // 'in' | 'out' | null
  const [amount, setAmount] = useState('')
  const [accountId, setAccountId] = useState('')
  const enabled = canRegisterCourier(order)

  const movesKey = ['order-courier', order?.id]
  const movesQuery = useQuery({
    queryKey: movesKey,
    queryFn: () => listOrderCourierMoves(order.id),
    enabled,
    staleTime: 0,
  })
  const accountsQuery = useQuery({
    queryKey: ['store-accounts', businessId],
    queryFn: () => listStoreAccounts(businessId),
    enabled: Boolean(enabled && action && businessId),
  })

  const mutation = useMutation({
    mutationFn: (vars) => ACTIONS[vars.dir].send({
      orderId: order.id, amount: vars.amount, accountId: vars.accountId,
    }),
    onSuccess: (_data, vars) => {
      notify.success(vars.dir === 'in' ? 'Mensajería cobrada registrada' : 'Pago al mensajero registrado', {
        description: 'Mueve la caja, pero no cuenta como ingreso ni gasto.',
      })
      setAction(null)
      queryClient.invalidateQueries({ queryKey: movesKey })
      for (const key of ['accounts', 'account-balances', 'dashboard']) {
        queryClient.invalidateQueries({ queryKey: [key] })
      }
    },
    onError: (err) => notify.error(getSupabaseErrorMessage(err)),
  })

  if (!enabled) return null

  const summary = courierSummary(movesQuery.data || [])
  const accounts = courierAccountOptions(accountsQuery.data || [], order.shipping_currency)
  const parsed = parseCourierAmount(amount)
  const chosen = accounts.find((a) => String(a.id) === String(accountId))

  const open = (dir) => {
    setAmount(dir === 'in' || !summary.collected ? suggestedCourierAmount(order) : String(summary.collected.amount))
    setAccountId('')
    setAction(dir)
  }

  const row = (dir, label, Icon, value) => (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <span className="flex min-w-0 items-center gap-2 text-sm">
        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="font-medium">{label}</span>
      </span>
      {value ? (
        <span className="text-sm font-semibold tabular-nums">{formatCatalogPrice(value.amount, value.currency)}</span>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={movesQuery.isLoading}
          onClick={() => open(dir)}
        >
          {dir === 'in' ? 'Registrar mensajería' : 'Pagar al mensajero'}
        </Button>
      )}
    </div>
  )

  return (
    <>
      <section aria-label="Mensajería de paso" className="space-y-2 rounded-lg border bg-background px-3 py-2.5">
        {row('in', 'Cobrada al cliente', ArrowDownToLine, summary.collected)}
        {row('out', 'Pagada al mensajero', ArrowUpFromLine, summary.paid)}
        <p className="text-xs text-muted-foreground">
          Dinero de paso: mueve la caja pero no es ingreso ni gasto del negocio.
          {summary.diff != null && summary.diff !== 0 && (
            <> Diferencia: {formatCatalogPrice(Math.abs(summary.diff), summary.collected.currency)}{summary.diff > 0 ? ' te quedan' : ' de más pagados'}.</>
          )}
        </p>
      </section>

      <Dialog open={Boolean(action)} onOpenChange={(v) => { if (!v && !mutation.isPending) setAction(null) }}>
        <DialogContent className="w-[calc(100vw-1.5rem)] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{action ? ACTIONS[action].title : ''}</DialogTitle>
            <DialogDescription>{action ? ACTIONS[action].description : ''}</DialogDescription>
          </DialogHeader>
          <div className="grid min-w-0 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="courier-amount">Monto</Label>
              <Input
                id="courier-amount"
                inputMode="decimal"
                className="h-10"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                aria-invalid={amount !== '' && parsed == null}
              />
              {amount !== '' && parsed == null && (
                <p className="text-xs text-destructive">Escribe un monto mayor que cero (máx. 2 decimales).</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="courier-account">Caja</Label>
              <select
                id="courier-account"
                className="h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
              >
                <option value="">Elige una caja…</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name} · {a.currency_code}</option>
                ))}
              </select>
              {chosen && (
                <p className="text-xs text-muted-foreground">Moneda: {chosen.currency_code}</p>
              )}
            </div>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setAction(null)} disabled={mutation.isPending}>Cancelar</Button>
            <Button
              loading={mutation.isPending}
              disabled={parsed == null || !chosen}
              onClick={() => mutation.mutate({ dir: action, amount: parsed, accountId: chosen.id })}
            >
              {action ? ACTIONS[action].confirm : ''}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
