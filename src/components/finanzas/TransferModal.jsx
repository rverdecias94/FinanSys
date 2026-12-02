/* eslint-disable react/prop-types */
import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowRight } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useCurrency } from '@/context/CurrencyContext'
import { createAccountTransfer } from '@/services/accounts'
import { validateTransferDraft } from '@/utils/accountBalances'
import { getSupabaseErrorMessage } from '@/services/notifications'
import { toast } from 'sonner'

function AccountOption({ account, formatCurrency }) {
  const icon = account.type === 'bank' ? '🏦' : '💵'
  return (
    <span className="flex items-baseline gap-1.5">
      <span>{icon}</span>
      <span className="font-medium">{account.name}</span>
      <span className="ml-auto text-xs text-muted-foreground tabular-nums">
        {formatCurrency(account.balance ?? 0, account.currency_code)}
      </span>
    </span>
  )
}

export function TransferModal({ open, onOpenChange, accounts = [], userId, businessId }) {
  const qc = useQueryClient()
  const { formatCurrency } = useCurrency()
  const clientUuidRef = useRef(null)

  const [fromId, setFromId] = useState('')
  const [toId, setToId] = useState('')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')

  const draftError = validateTransferDraft({ fromId, toId, amount, accounts })

  const mutation = useMutation({
    mutationFn: () => {
      if (!clientUuidRef.current) clientUuidRef.current = crypto.randomUUID()
      return createAccountTransfer(
        { fromAccountId: fromId, toAccountId: toId, amount, note, clientUuid: clientUuidRef.current },
        userId,
        businessId,
      )
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['accounts'] })
      onOpenChange(false)
      toast.success(data?.idempotent ? 'La transferencia ya existía.' : 'Transferencia registrada.')
      setFromId(''); setToId(''); setAmount(''); setNote(''); clientUuidRef.current = null
    },
    onError: (err) => toast.error(getSupabaseErrorMessage(err)),
  })

  const fromAccount = accounts.find((a) => String(a.id) === String(fromId))

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) { clientUuidRef.current = null } onOpenChange(v) }}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>Transferir entre cajas</DialogTitle>
          <DialogDescription>
            Mueve dinero de una cuenta a otra. No se registra como ingreso ni gasto.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-2">
          {/* Desde */}
          <div className="grid gap-1.5">
            <Label htmlFor="from-account">Desde</Label>
            <Select value={fromId} onValueChange={(v) => { setFromId(v); if (v === toId) setToId('') }}>
              <SelectTrigger id="from-account" className="h-11">
                <SelectValue placeholder="Cuenta de origen" />
              </SelectTrigger>
              <SelectContent>
                {accounts.map((a) => (
                  <SelectItem key={a.id} value={String(a.id)}>
                    <AccountOption account={a} formatCurrency={formatCurrency} />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Flecha + monto */}
          <div className="flex items-end gap-2">
            <div className="grid flex-1 gap-1.5">
              <Label htmlFor="transfer-amount">Monto</Label>
              <Input
                id="transfer-amount"
                type="number"
                min="0.01"
                step="0.01"
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="h-11 text-right tabular-nums"
              />
            </div>
            <div className="pb-[3px]">
              <ArrowRight className="h-5 w-5 text-muted-foreground" />
            </div>
            {/* Hacia */}
            <div className="grid flex-1 gap-1.5">
              <Label htmlFor="to-account">Hacia</Label>
              <Select value={toId} onValueChange={setToId}>
                <SelectTrigger id="to-account" className="h-11">
                  <SelectValue placeholder="Cuenta de destino" />
                </SelectTrigger>
                <SelectContent>
                  {accounts
                    .filter((a) => String(a.id) !== String(fromId))
                    .map((a) => (
                      <SelectItem
                        key={a.id}
                        value={String(a.id)}
                        disabled={
                          fromAccount
                            ? String(a.currency_code).toUpperCase() !== String(fromAccount.currency_code).toUpperCase()
                            : false
                        }
                      >
                        <AccountOption account={a} formatCurrency={formatCurrency} />
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Moneda inferida */}
          {fromAccount && (
            <p className="text-xs text-muted-foreground">
              Moneda: {fromAccount.currency_code}. Solo puedes elegir cuentas de la misma moneda.
            </p>
          )}

          {/* Nota */}
          <div className="grid gap-1.5">
            <Label htmlFor="transfer-note">Nota <span className="text-muted-foreground">(opcional)</span></Label>
            <Input
              id="transfer-note"
              placeholder="Ej: cambio de caja para venta"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="h-11"
            />
          </div>

          {/* Error de validación local */}
          {draftError && (
            <p className="text-xs text-destructive">{draftError}</p>
          )}

          <Button
            onClick={() => mutation.mutate()}
            disabled={!!draftError || mutation.isPending}
            className="h-11 w-full"
            loading={mutation.isPending}
          >
            Transferir
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
