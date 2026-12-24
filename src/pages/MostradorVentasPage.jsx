import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import {
  Ban, ChevronDown, ChevronLeft, Loader2, Printer, Receipt, Share2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { useBusiness } from '@/context/BusinessContext'
import { usePermissions } from '@/context/PermissionContext'
import { listCounterSales } from '@/services/posSales'
import { getPosContext } from '@/services/store'
import { reverseSale } from '@/services/finanzas'
import { groupCounterSales, buildSaleReceipt } from '@/utils/posSalesHistory'
import {
  downloadPosReceiptPdf, receiptFolio, receiptText, whatsappShareUrl,
} from '@/utils/posReceipt'
import { formatCatalogPrice } from '@/utils/publicCatalog'
import { formatLineQty } from '@/utils/posTicket'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'

const PAGE_SIZE = 10

function TotalsLine({ totals, voided }) {
  if (!totals.length) return <span className="text-sm text-muted-foreground">—</span>
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
      {totals.map((t) => (
        <span
          key={t.currency}
          className={`text-sm font-semibold tabular-nums ${voided ? 'text-muted-foreground line-through' : 'text-success'}`}
        >
          {formatCatalogPrice(t.amount, t.currency)}
        </span>
      ))}
    </div>
  )
}

function SaleCard({ ticket, businessName, storeWhatsapp, canVoid, onVoid }) {
  const [open, setOpen] = useState(false)

  const when = ticket.date ? format(new Date(ticket.date), 'dd/MM/yyyy HH:mm') : '—'
  const receipt = useMemo(
    () => buildSaleReceipt(ticket, { businessName, storeWhatsapp }),
    [ticket, businessName, storeWhatsapp],
  )

  const share = () => {
    const phone = ticket.customerPhone || storeWhatsapp
    window.open(whatsappShareUrl(receiptText(receipt), phone), '_blank', 'noopener,noreferrer')
  }
  const print = async () => {
    try {
      await downloadPosReceiptPdf(receipt)
    } catch (e) {
      notify.error(getSupabaseErrorMessage(e) || 'No se pudo generar el PDF')
    }
  }

  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-sm transition-colors">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-start justify-between gap-3 text-left"
        aria-expanded={open}
      >
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold tracking-tight">{receiptFolio(receipt)}</span>
            {ticket.voided && (
              <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">
                Anulada
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {when}
            {ticket.customer ? ` · ${ticket.customer}` : ''}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <TotalsLine totals={ticket.totals} voided={ticket.voided} />
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </div>
      </button>

      {open && (
        <div className="mt-3 space-y-3 border-t border-border/60 pt-3">
          <ul className="space-y-1.5">
            {ticket.lines.length === 0 && (
              <li className="text-sm text-muted-foreground">Sin líneas registradas.</li>
            )}
            {ticket.lines.map((l, i) => (
              <li key={i} className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">
                  <span className="tabular-nums text-muted-foreground">{formatLineQty(l)}</span> × {l.name}
                </span>
                <span className="shrink-0 tabular-nums">{formatCatalogPrice(l.amount, l.currency)}</span>
              </li>
            ))}
          </ul>

          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={print}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              Reimprimir
            </Button>
            <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={share}>
              <Share2 className="h-4 w-4" aria-hidden="true" />
              Compartir
            </Button>
            {canVoid && !ticket.voided && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5 text-destructive hover:text-destructive"
                onClick={() => onVoid(ticket)}
              >
                <Ban className="h-4 w-4" aria-hidden="true" />
                Anular
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Historial de ventas del Mostrador (Fase 3): independiente de los Pedidos del Sitio Web.
 * Lo ve el titular o un miembro con `finanzas.view` (el cajero no lee transactions).
 * Anular reutiliza reverse_sale y requiere finanzas.edit + warehouse.move (o ser titular).
 */
export default function MostradorVentasPage() {
  const { businessId, isOwner } = useBusiness()
  const { hasPermission } = usePermissions()
  const queryClient = useQueryClient()

  const canView = isOwner || hasPermission('finanzas.view')
  const canVoid = isOwner || (hasPermission('finanzas.edit') && hasPermission('warehouse.move'))

  const [visible, setVisible] = useState(PAGE_SIZE)
  const [toVoid, setToVoid] = useState(null)

  const salesQuery = useQuery({
    queryKey: ['counter-sales', businessId],
    queryFn: () => listCounterSales(businessId),
    enabled: Boolean(businessId && canView),
  })
  const ctxQuery = useQuery({
    queryKey: ['pos-context-brand', businessId],
    queryFn: () => getPosContext(),
    enabled: Boolean(businessId && canView),
    staleTime: 5 * 60 * 1000,
  })

  const tickets = useMemo(() => groupCounterSales(salesQuery.data?.rows), [salesQuery.data])

  const voidMutation = useMutation({
    mutationFn: async (ticket) => {
      // reverse_sale anula toda la moneda; recorremos una fila viva por moneda.
      for (const id of ticket.activeLegIds) await reverseSale(id)
    },
    onSuccess: () => {
      notify.success('Venta anulada: se repuso el stock y se ajustó la caja')
      queryClient.invalidateQueries({ queryKey: ['counter-sales', businessId] })
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      setToVoid(null)
    },
    onError: (e) => notify.error(getSupabaseErrorMessage(e) || 'No se pudo anular la venta'),
  })

  const businessName = ctxQuery.data?.business_name
  const storeWhatsapp = ctxQuery.data?.store_whatsapp || ''

  const onVoid = useCallback((ticket) => setToVoid(ticket), [])

  if (!canView) {
    return (
      <div className="flex h-64 items-center justify-center px-4 text-center">
        <p className="text-muted-foreground">No tienes acceso al historial de ventas del Mostrador.</p>
      </div>
    )
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex flex-col gap-2">
        <Button variant="ghost" size="sm" className="-ml-2 w-fit gap-1.5 text-muted-foreground" asChild>
          <Link to="/mostrador">
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            Volver al Mostrador
          </Link>
        </Button>
        <div className="flex items-center justify-between gap-3">
          <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight sm:text-3xl">
            <div className="rounded-lg bg-primary/10 p-2">
              <Receipt className="h-8 w-8 text-primary" aria-hidden="true" />
            </div>
            Ventas del Mostrador
          </h1>
        </div>
        <p className="text-sm text-muted-foreground">
          Las ventas cobradas en persona. Los pedidos del Sitio Web se gestionan aparte.
        </p>
      </div>

      {salesQuery.isLoading ? (
        <div className="flex h-40 items-center justify-center">
          <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
        </div>
      ) : salesQuery.isError ? (
        <p className="rounded-md bg-muted/40 px-4 py-6 text-center text-sm text-muted-foreground">
          No se pudo cargar el historial. Recarga la página para intentarlo de nuevo.
        </p>
      ) : tickets.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card/40 px-4 py-12 text-center">
          <Receipt className="mx-auto mb-3 h-10 w-10 text-muted-foreground/60" aria-hidden="true" />
          <p className="font-medium">Aún no hay ventas en el Mostrador</p>
          <p className="mt-1 text-sm text-muted-foreground">Cuando cobres una venta aparecerá aquí.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {tickets.slice(0, visible).map((t) => (
            <SaleCard
              key={t.key}
              ticket={t}
              businessName={businessName}
              storeWhatsapp={storeWhatsapp}
              canVoid={canVoid}
              onVoid={onVoid}
            />
          ))}
          {visible < tickets.length && (
            <div className="pt-1 text-center">
              <Button type="button" variant="outline" onClick={() => setVisible((v) => v + PAGE_SIZE)}>
                Cargar más ({tickets.length - visible})
              </Button>
            </div>
          )}
          {salesQuery.data?.truncated && (
            <p className="text-center text-xs text-muted-foreground">
              Se muestran las ventas más recientes.
            </p>
          )}
        </div>
      )}

      <Dialog open={Boolean(toVoid)} onOpenChange={(v) => { if (!v) setToVoid(null) }}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle className="text-destructive">Anular venta</DialogTitle>
            <DialogDescription className="pt-2">
              Se repondrá el stock y la caja quedará como si no se hubiera cobrado. La venta quedará
              marcada como anulada. Esta acción no se puede deshacer.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-4 gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setToVoid(null)} disabled={voidMutation.isPending}>
              Cancelar
            </Button>
            <Button
              variant="destructive"
              onClick={() => voidMutation.mutate(toVoid)}
              loading={voidMutation.isPending}
            >
              Anular venta
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
