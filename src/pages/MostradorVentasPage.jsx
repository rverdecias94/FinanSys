import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { es } from 'date-fns/locale'
import {
  Ban, CalendarDays, ChevronDown, ChevronLeft, Loader2, Printer, Receipt, Search, Share2, X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Calendar } from '@/components/ui/calendar'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { ResponsiveListing, LISTING_MOBILE_PAGE_SIZE } from '@/components/common/ResponsiveListing'
import { useBusiness } from '@/context/BusinessContext'
import { usePermissions } from '@/context/PermissionContext'
import { listCounterSales } from '@/services/posSales'
import { getPosContext } from '@/services/store'
import { reverseSale } from '@/services/finanzas'
import { groupCounterSales, buildSaleReceipt, SALE_PERIODS, withinSalePeriod } from '@/utils/posSalesHistory'
import {
  downloadPosReceiptPdf, folioShortNumber, receiptText, whatsappShareUrl,
} from '@/utils/posReceipt'
import { formatCatalogPrice } from '@/utils/publicCatalog'
import { formatLineQty } from '@/utils/posTicket'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'

const STATE_FILTERS = [
  { key: 'all', label: 'Todas' },
  { key: 'active', label: 'Cobradas' },
  { key: 'void', label: 'Anuladas' },
]

// Grupo de «pastillas» para elegir UNA opción (estado o periodo).
function ChipGroup({ options, value, onChange, ariaLabel }) {
  return (
    <div className="flex flex-wrap gap-1 rounded-lg bg-muted p-1" role="radiogroup" aria-label={ariaLabel}>
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          role="radio"
          aria-checked={value === o.key}
          onClick={() => onChange(o.key)}
          className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
            value === o.key ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

// Filtra por estado y por texto (número corto «#8», folio o cliente).
function matchesFilters(ticket, query, estado) {
  if (estado === 'active' && ticket.voided) return false
  if (estado === 'void' && !ticket.voided) return false
  const q = query.trim().toLowerCase()
  if (!q) return true
  const num = folioShortNumber(ticket.folio).toLowerCase()
  return (
    String(ticket.folio || '').toLowerCase().includes(q)
    || num.includes(q)
    || num.replace('#', '').includes(q)
    || String(ticket.customer || '').toLowerCase().includes(q)
  )
}

function TotalsLine({ totals, voided }) {
  if (!totals.length) return <span className="text-sm text-muted-foreground">—</span>
  return (
    <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-0.5">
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
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-base font-bold tracking-tight">Venta {folioShortNumber(ticket.folio)}</span>
            {ticket.voided && (
              <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">
                Anulada
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {ticket.folio || '—'} · {when}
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
 * Listado uniforme: paginado en desktop, scroll infinito en móvil (15 por bloque).
 */
export default function MostradorVentasPage() {
  const { businessId, isOwner } = useBusiness()
  const { hasPermission } = usePermissions()
  const queryClient = useQueryClient()

  const canView = isOwner || hasPermission('finanzas.view')
  const canVoid = isOwner || (hasPermission('finanzas.edit') && hasPermission('warehouse.move'))

  const [query, setQuery] = useState('')
  const [estado, setEstado] = useState('all')
  const [period, setPeriod] = useState('month')
  const [range, setRange] = useState({ from: '', to: '' })

  // El Calendar en modo rango habla con Date[]; el filtro usa 'YYYY-MM-DD' local.
  const toDateKey = (d) =>
    d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : ''
  const rangeValue = useMemo(() => {
    const toDate = (s) => {
      if (!s) return null
      const [y, m, d] = s.split('-').map(Number)
      return new Date(y, (m || 1) - 1, d || 1)
    }
    return [toDate(range.from), toDate(range.to)].filter(Boolean)
  }, [range])
  const [rangeOpen, setRangeOpen] = useState(false)
  const rangeComplete = Boolean(range.from && range.to)
  const showCalendar = period === 'range' && (rangeOpen || !rangeComplete)
  const showRangeSummary = period === 'range' && rangeComplete && !rangeOpen
  const rangeLabel = useMemo(() => {
    if (rangeValue.length < 2) return ''
    return `${format(rangeValue[0], 'd MMM', { locale: es })} – ${format(rangeValue[1], 'd MMM', { locale: es })}`
  }, [rangeValue])

  const onPeriodChange = useCallback((key) => {
    setPeriod(key)
    if (key === 'range') setRangeOpen(true)
  }, [])
  const onRangeChange = useCallback((dates) => {
    const arr = Array.isArray(dates) ? dates : []
    setRange({ from: toDateKey(arr[0]), to: toDateKey(arr[1]) })
    // Al completar inicio y fin, se oculta el calendario (queda el resumen).
    if (arr.filter(Boolean).length >= 2) setRangeOpen(false)
  }, [])
  const clearRange = useCallback(() => {
    setRange({ from: '', to: '' })
    setRangeOpen(true)
  }, [])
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

  const allTickets = useMemo(() => groupCounterSales(salesQuery.data?.rows), [salesQuery.data])
  const tickets = useMemo(
    () => allTickets.filter((t) => withinSalePeriod(t.date, period, range) && matchesFilters(t, query, estado)),
    [allTickets, period, range, query, estado],
  )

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

  const renderItem = useCallback(
    (t) => (
      <SaleCard
        ticket={t}
        businessName={businessName}
        storeWhatsapp={storeWhatsapp}
        canVoid={canVoid}
        onVoid={onVoid}
      />
    ),
    [businessName, storeWhatsapp, canVoid, onVoid],
  )

  // El agrupado por folio es en cliente; ResponsiveListing solo rebana el array ya filtrado.
  const listQueryFn = useCallback(
    ({ page, pageSize }) => Promise.resolve({
      data: tickets.slice((page - 1) * pageSize, page * pageSize),
      count: tickets.length,
    }),
    [tickets],
  )

  if (!canView) {
    return (
      <div className="flex h-64 items-center justify-center px-4 text-center">
        <p className="text-muted-foreground">No tienes acceso al historial de ventas del Mostrador.</p>
      </div>
    )
  }

  const hasAny = allTickets.length > 0

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex flex-col gap-2">
        <Button variant="ghost" size="sm" className="-ml-2 w-fit gap-1.5 text-muted-foreground" asChild>
          <Link to="/mostrador">
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            Volver al Mostrador
          </Link>
        </Button>
        <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight sm:text-3xl">
          <div className="rounded-lg bg-primary/10 p-2">
            <Receipt className="h-8 w-8 text-primary" aria-hidden="true" />
          </div>
          Ventas del Mostrador
        </h1>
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
      ) : (
        <>
          {hasAny && (
            <div className="space-y-3">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Buscar por número o cliente…"
                    className="h-11 pl-9 pr-9"
                    inputMode="search"
                    aria-label="Buscar venta"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      aria-label="Limpiar búsqueda"
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-muted"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
                <ChipGroup options={STATE_FILTERS} value={estado} onChange={setEstado} ariaLabel="Filtrar por estado" />
              </div>
              <div className="relative flex flex-wrap items-center gap-2">
                <ChipGroup options={SALE_PERIODS} value={period} onChange={onPeriodChange} ariaLabel="Filtrar por fecha" />
                {showRangeSummary && (
                  <div className="inline-flex items-center gap-1.5 rounded-full border bg-muted/60 py-1 pl-3 pr-1 text-sm">
                    <CalendarDays className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <button
                      type="button"
                      onClick={() => setRangeOpen(true)}
                      className="font-medium text-foreground hover:underline"
                    >
                      {rangeLabel}
                    </button>
                    <button
                      type="button"
                      onClick={clearRange}
                      aria-label="Quitar el rango de fechas"
                      className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}
                {showCalendar && (
                  <div className="absolute left-0 top-full z-30 mt-2">
                    <Calendar inline mode="range" value={rangeValue} onChange={onRangeChange} className="shadow-xl" />
                  </div>
                )}
              </div>
            </div>
          )}

          <ResponsiveListing
            queryKey={['counter-sales-view', businessId, query, estado, period, range.from, range.to, salesQuery.dataUpdatedAt]}
            queryFn={listQueryFn}
            enabled={canView}
            renderItem={renderItem}
            getItemKey={(t) => t.key}
            emptyIcon={Receipt}
            emptyMessage={hasAny ? 'No hay ventas que coincidan con el filtro.' : 'Aún no hay ventas en el Mostrador. Cuando cobres una venta aparecerá aquí.'}
            mobilePageSize={LISTING_MOBILE_PAGE_SIZE}
          />
        </>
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
