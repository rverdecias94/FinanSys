import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ChevronRight, RotateCw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { useFailedPosSales, removeFailedPosSale } from '@/offline/posFailedSales'
import { retryFailedPosSale } from '@/offline/posFailedRetry'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'
import { isNetworkError } from '@/offline/isNetworkError'
import { formatCatalogPrice } from '@/utils/publicCatalog'
import { formatLineQty } from '@/utils/posTicket'

function formatWhen(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('es', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

function FailedRow({ sale, online, busy, onRetry, onDiscard }) {
  const total = sale.totals.map((t) => formatCatalogPrice(t.amount, t.currency)).join(' + ')
  return (
    <li className="min-w-0 space-y-2.5 rounded-xl border border-destructive/30 border-l-4 border-l-destructive bg-destructive/5 p-3">
      <div className="flex min-w-0 items-baseline justify-between gap-3">
        <span className="shrink-0 text-xs text-muted-foreground">{formatWhen(sale.failedAt)}</span>
        {total && <span className="min-w-0 truncate text-right text-sm font-bold tabular-nums">{total}</span>}
      </div>

      <p className="flex min-w-0 items-start gap-1.5 text-sm font-medium text-destructive">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 break-words">{sale.reason}</span>
      </p>

      {sale.lines.length > 0 ? (
        <ul className="space-y-0.5 text-sm text-muted-foreground">
          {sale.lines.map((l, i) => (
            <li key={i} className="flex min-w-0 justify-between gap-3">
              <span className="min-w-0 truncate">{formatLineQty(l)} × {l.name}</span>
              <span className="shrink-0 tabular-nums">{formatCatalogPrice(l.amount, l.currency)}</span>
            </li>
          ))}
        </ul>
      ) : (
        sale.summary && <p className="break-words text-sm text-muted-foreground">{sale.summary}</p>
      )}

      <p className="truncate font-mono text-[11px] text-muted-foreground/80" title={sale.clientUuid}>
        {sale.clientUuid}
      </p>

      <div className="grid grid-cols-2 gap-2">
        <Button
          type="button"
          size="sm"
          className="h-9 gap-1.5"
          disabled={!online || busy}
          loading={busy}
          onClick={() => onRetry(sale)}
        >
          {!busy && <RotateCw className="h-4 w-4" aria-hidden="true" />}
          Reintentar
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-9 gap-1.5 text-destructive hover:text-destructive"
          disabled={busy}
          onClick={() => onDiscard(sale)}
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          Descartar
        </Button>
      </div>
      {!online && (
        <p className="text-xs text-muted-foreground">Sin conexión: podrás reintentar al volver la red.</p>
      )}
    </li>
  )
}

/**
 * Bandeja de ventas que el servidor rechazó al sincronizar. Solo se pinta si hay alguna.
 * «Reintentar» re-encola con el mismo client_uuid (idempotente); «Descartar» pide confirmación.
 */
export default function PosFailedSales({ online }) {
  const failed = useFailedPosSales()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [busyUuid, setBusyUuid] = useState(null)
  const [toDiscard, setToDiscard] = useState(null)

  if (failed.length === 0 && !open) return null

  const retry = async (sale) => {
    setBusyUuid(sale.clientUuid)
    try {
      await retryFailedPosSale(queryClient, sale.clientUuid)
      notify.success('Venta registrada.')
    } catch (err) {
      if (isNetworkError(err)) notify.error('Sin conexión: la venta sigue en la bandeja.')
      else notify.error(`El servidor la rechazó otra vez: ${getSupabaseErrorMessage(err)}`)
    } finally {
      setBusyUuid(null)
    }
  }

  const count = failed.length
  return (
    <>
      {count > 0 && <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full min-w-0 items-center gap-2 rounded-xl border border-destructive/40 border-l-4 border-l-destructive bg-destructive/5 px-3 py-2.5 text-left text-sm transition-colors hover:bg-destructive/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="font-semibold text-destructive">
            {count === 1 ? '1 venta con error' : `${count} ventas con error`}
          </span>{' '}
          <span className="text-muted-foreground">el servidor las rechazó. Regularízalas.</span>
        </span>
        <span className="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-destructive px-1.5 text-xs font-bold tabular-nums text-destructive-foreground">
          {count}
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader className="pr-6">
            <DialogTitle>Ventas con error</DialogTitle>
            <DialogDescription>
              El servidor rechazó estas ventas al sincronizar. Reintenta cuando lo hayas corregido
              (p. ej. el stock) o descártalas.
            </DialogDescription>
          </DialogHeader>
          {count === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No quedan ventas con error.</p>
          ) : (
            <ul className="min-w-0 space-y-3">
              {failed.map((sale) => (
                <FailedRow
                  key={sale.clientUuid}
                  sale={sale}
                  online={online}
                  busy={busyUuid === sale.clientUuid}
                  onRetry={retry}
                  onDiscard={setToDiscard}
                />
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(toDiscard)}
        onOpenChange={(v) => { if (!v) setToDiscard(null) }}
        tone="destructive"
        title="¿Descartar esta venta?"
        description="Se elimina de la bandeja y no se registrará en el sistema. Esta acción no se puede deshacer."
        confirmText="Descartar"
        onConfirm={() => {
          if (toDiscard) removeFailedPosSale(toDiscard.clientUuid)
          setToDiscard(null)
        }}
      />
    </>
  )
}
