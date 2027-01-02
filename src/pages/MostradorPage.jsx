import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { BarcodeScannerDialog } from '@/components/barcode/BarcodeScannerDialog'
import { onlineManager, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle, BadgePercent, Banknote, Camera, CheckCircle2, ChevronUp, ClipboardList, CloudOff, Crown, FileDown, Loader2, MessageCircle, Minus, Plus, Receipt, ScanBarcode,
  Pencil, Search, Settings, ShoppingCart, Trash2, UserRound, WifiOff, X, XCircle,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useIsMobile } from '@/hooks/useIsMobile'
import { useBusiness } from '@/context/BusinessContext'
import { usePermissions } from '@/context/PermissionContext'
import { useFxGate } from '@/context/FxGateContext'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { usePendingPosSales } from '@/hooks/usePendingPosSales'
import { POS_SALE_CREATE_KEY } from '@/offline/mutationDefaults'
import { applyOptimisticPosStock, buildPosSaleSummary } from '@/offline/optimisticPos'
import { isNetworkError } from '@/offline/isNetworkError'
import { markOffline } from '@/offline/networkGuard'
import { useSubscription } from '@/context/SubscriptionContext'
import { isPaidPlanId } from '@/lib/plans'
import PosOfflineBanner from '@/components/mostrador/PosOfflineBanner'
import PosFailedSales from '@/components/mostrador/PosFailedSales'
import { MostradorCajaNotice } from '@/components/config/ConfigReview'
import { PendingWebOrdersNotice } from '@/components/tienda/PendingWebOrders'
import CustomerPicker from '@/components/mostrador/CustomerPicker'
import WeightDialog from '@/components/mostrador/WeightDialog'
import ShiftPanel from '@/components/mostrador/ShiftPanel'
import { getSupabaseErrorMessage, notify } from '@/services/notifications'
import { notifyOfflineQueued } from '@/services/notifyWrap'
import { getPosContext, uploadPaymentProof } from '@/services/store'
import ProofCapture from '@/components/common/ProofCapture'
import MultiPaymentEditor, { newPaymentRow } from '@/components/mostrador/MultiPaymentEditor'
import { todayLocalIso } from '@/utils/dailyFxReminder'
import {
  allocatePayments, buildCounterSaleArgs, buildLines, changeFor, crossPayment, cupPerUnit, defaultAccountId, exactTender,
  findProductByCode, formatLineQty, formatQty, isCrossPayment, isMeasureProduct, maxQty, setLineQty,
  parseAmount, posShortcut, ticketItemCount, totalsByCurrency,
} from '@/utils/posTicket'
import {
  buildReceipt, downloadPosReceiptPdf, folioShortNumber, receiptFolio, receiptText, whatsappShareUrl,
} from '@/utils/posReceipt'
import { formatCatalogPrice } from '@/utils/publicCatalog'
import { stockUnitShort } from '@/utils/stockUnit'
import { listGroups } from '@/services/loyalty'
import { applyLoyaltyToLines, discountPctOf, loyaltyDiscountTotals, recognitionLabel, resolveGroup } from '@/utils/loyalty'

// Por debajo de este stock se avisa «Quedan N» (igual que la tienda pública).
const LOW_STOCK_THRESHOLD = 5

function MostradorUpsell() {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center px-4 py-16 text-center">
      <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-2xl bg-primary/10">
        <Crown className="h-10 w-10 text-primary" aria-hidden="true" />
      </div>
      <h2 className="text-2xl font-bold tracking-tight">Mostrador — planes Negocio y Élite</h2>
      <p className="mt-3 max-w-md text-muted-foreground">
        Cobra tus ventas en persona desde un punto de venta ágil, con tus productos a un toque.
        Disponible en los planes <strong>Negocio</strong> y <strong>Élite</strong>.
      </p>
      <Button className="mt-6" asChild>
        <a href="/cuenta/plan">Ver planes</a>
      </Button>
    </div>
  )
}

// Estado de stock: «Agotado» / «Quedan N» / null (stock suficiente).
function stockStatus(product) {
  const stock = Number(product.stock)
  if (!Number.isFinite(stock) || stock <= 0) return { soldOut: true, low: null }
  if (stock <= LOW_STOCK_THRESHOLD) return { soldOut: false, low: stock }
  return { soldOut: false, low: null }
}

function ProductTile({ product, inTicket, onAdd, onQty, onWeight }) {
  const { soldOut, low } = stockStatus(product)
  const measure = isMeasureProduct(product)
  const selected = inTicket > 0
  const hasBadge = soldOut || low != null
  // Micro-confirmación: un «pop» breve cuando sube la cantidad (respeta reduced-motion vía CSS).
  const [pop, setPop] = useState(false)
  const prevQty = useRef(inTicket)
  useEffect(() => {
    if (inTicket > prevQty.current) setPop(true)
    prevQty.current = inTicket
  }, [inTicket])
  return (
    <div
      role="group"
      aria-label={selected ? `${product.name}, ${measure ? formatQty(inTicket, product) : inTicket} en el ticket` : product.name}
      onAnimationEnd={() => setPop(false)}
      className={`flex min-w-0 flex-col gap-1.5 rounded-xl border p-2.5 shadow-sm transition-colors sm:p-3 ${selected ? 'border-primary bg-primary/15 ring-1 ring-primary dark:bg-primary/30' : 'bg-card'} ${pop ? 'pos-tile-pop' : ''}`}
    >
      {/* Categoría + estado del stock (no comparten espacio con la cantidad) */}
      <div className="flex min-h-5 items-start justify-between gap-1.5">
        <p className={`min-w-0 truncate text-[11px] font-medium uppercase text-muted-foreground ${hasBadge ? 'hidden sm:block' : ''}`}>
          {product.category}
        </p>
        {soldOut ? (
          <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive">
            <XCircle className="h-3 w-3" aria-hidden="true" />
            Agotado
          </span>
        ) : low != null && (
          <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-semibold text-warning">
            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
            {measure ? `Quedan ${formatQty(low, product)}` : low === 1 ? 'Última unidad' : `Quedan ${low}`}
          </span>
        )}
      </div>

      {/* Toda la zona del nombre y el precio añade el producto (área táctil grande) */}
      <button
        type="button"
        onClick={() => onAdd(product)}
        disabled={soldOut}
        aria-label={soldOut ? `${product.name}, agotado` : `Añadir ${product.name}`}
        className={`flex min-w-0 flex-1 flex-col gap-1.5 rounded-lg text-left transition-colors ${selected ? 'hover:bg-primary/10' : 'hover:bg-muted/40'} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60`}
      >
        <h3 className="line-clamp-2 min-h-[2.5rem] text-[15px] font-semibold leading-snug">{product.name}</h3>
        {/* Precio y unidad en dos líneas fijas: nunca se parten a mitad */}
        <p className="mt-auto leading-tight">
          <span className={`block text-[15px] font-bold tabular-nums ${selected ? 'text-success' : 'text-primary'}`}>
            {formatCatalogPrice(product.unit_price, product.currency)}
          </span>
          <span className="block text-xs text-muted-foreground">/ {stockUnitShort(product.stock_unit)}</span>
        </p>
      </button>

      {/* En el ticket: restar, cambiar o quitar sin abrir el ticket */}
      {selected && (
        <div className="flex items-center justify-between gap-2 border-t pt-2">
          {measure ? (
            <>
              <button
                type="button"
                onClick={() => onWeight(product)}
                aria-label={`Cambiar la cantidad de ${product.name}`}
                className="inline-flex h-10 min-w-0 items-center gap-1.5 rounded-lg border bg-background px-3 text-sm font-semibold tabular-nums transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="truncate">{formatQty(inTicket, product)}</span>
                <Pencil className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onQty(product, 0)}
                aria-label={`Quitar ${product.name} del ticket`}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </>
          ) : (
            <Stepper
              quantity={inTicket}
              max={maxQty(product)}
              ariaName={product.name}
              onChange={(q) => onQty(product, q)}
            />
          )}
        </div>
      )}
    </div>
  )
}

/* ── Stepper de cantidad (molde de Tienda.jsx, con tokens del tema) ───── */

function Stepper({ quantity, max, onChange, ariaName }) {
  const btn = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border bg-background transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40'
  return (
    <div className="inline-flex items-center gap-1">
      <button type="button" className={btn} aria-label={`Quitar uno de ${ariaName}`} onClick={() => onChange(quantity - 1)}>
        <Minus className="h-4 w-4" aria-hidden="true" />
      </button>
      <span className="w-8 text-center text-sm font-semibold tabular-nums" aria-live="polite">{quantity}</span>
      <button
        type="button"
        className={btn}
        aria-label={quantity >= max ? `Máximo disponible de ${ariaName}` : `Añadir uno de ${ariaName}`}
        disabled={quantity >= max}
        onClick={() => onChange(quantity + 1)}
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  )
}

/* ── Ticket ───────────────────────────────────────────────────────────── */

function TicketPanel({
  lines, totals, loyalty, onQty, onWeight, onClear, businessId,
  customer, onCustomer, canPickCustomer, canCreateCustomer, note, onNote,
  onCheckout, inSheet = false,
}) {
  const count = ticketItemCount(lines)
  return (
    <Card
      className={inSheet
        ? 'flex min-h-0 flex-1 flex-col rounded-none border-0 shadow-none'
        : 'flex flex-col lg:sticky lg:top-4 lg:max-h-[calc(100dvh-6rem)]'}
    >
      {/* En la hoja móvil la X de cerrar ocupa la esquina: se deja hueco a la derecha. */}
      <CardHeader className={`flex-row items-center justify-between space-y-0 pb-3 ${inSheet ? 'pr-14' : ''}`}>
        <CardTitle className="flex items-center gap-2 text-base">
          <Receipt className="h-4 w-4" aria-hidden="true" />
          Ticket
          {count > 0 && (
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-bold tabular-nums text-primary">{count}</span>
          )}
        </CardTitle>
        {lines.length > 0 && (
          <Button type="button" variant="ghost" size="sm" className="gap-1.5 text-muted-foreground hover:text-destructive" onClick={onClear}>
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Vaciar
          </Button>
        )}
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
        {lines.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed px-4 py-10 text-center lg:min-h-[16rem]">
            <ShoppingCart className="mb-3 h-8 w-8 text-muted-foreground/40" aria-hidden="true" />
            <p className="font-medium text-muted-foreground">Aún no hay productos</p>
            <p className="mt-1 text-sm text-muted-foreground">Toca un producto o escanea un código para añadirlo.</p>
          </div>
        ) : (
          <>
            <ul className="divide-y rounded-xl border">
              {lines.map((line) => (
                <li key={line.productId} className="space-y-2 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="line-clamp-2 text-sm font-semibold leading-snug">{line.name}</p>
                      <p className="text-xs tabular-nums text-muted-foreground">
                        {formatCatalogPrice(line.unit_price, line.currency)} / {stockUnitShort(line.stock_unit)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onQty(line.product, 0)}
                      aria-label={`Quitar ${line.name} del ticket`}
                      className="shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    {isMeasureProduct(line.product) ? (
                      <button
                        type="button"
                        onClick={() => onWeight(line.product)}
                        aria-label={`Cambiar la cantidad de ${line.name}`}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border bg-background px-3 text-sm font-semibold tabular-nums transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {formatLineQty(line)}
                        <Pencil className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                      </button>
                    ) : (
                      <Stepper
                        quantity={line.quantity}
                        max={maxQty(line.product)}
                        ariaName={line.name}
                        onChange={(q) => onQty(line.product, q)}
                      />
                    )}
                    <span className="text-sm font-bold tabular-nums">{formatCatalogPrice(line.amount, line.currency)}</span>
                  </div>
                </li>
              ))}
            </ul>

            <div className="space-y-1.5 rounded-xl bg-muted/40 px-3 py-2.5">
              {loyalty && loyalty.pct > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-border/60 pb-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-success">
                    <BadgePercent className="h-4 w-4" aria-hidden="true" />
                    {loyalty.groupName ? `Cliente ${loyalty.groupName}` : 'Cliente'} · −{Number(loyalty.pct)} %
                  </span>
                  {loyalty.discount?.length > 0 && (
                    <span className="text-xs font-medium text-success tabular-nums">
                      −{loyalty.discount.map((d) => formatCatalogPrice(d.amount, d.currency)).join(' · ')}
                    </span>
                  )}
                </div>
              )}
              {totals.map(({ currency, amount }) => (
                <div key={currency} className="flex items-baseline justify-between gap-3 text-base font-extrabold tabular-nums">
                  <span className="text-sm font-medium text-muted-foreground">Subtotal {currency}</span>
                  <span>{formatCatalogPrice(amount, currency)}</span>
                </div>
              ))}
            </div>
          </>
        )}

        <div className="space-y-4 border-t pt-4">
          {/* Los clientes salen de Contactos (finanzas.view): un Cajero con solo pos.use no los ve. */}
          {canPickCustomer && (
            <div className="space-y-1.5">
              <Label htmlFor="pos-customer" className="text-xs font-medium text-muted-foreground">Cliente (opcional)</Label>
              <CustomerPicker businessId={businessId} customer={customer} onChange={onCustomer} canCreate={canCreateCustomer} />
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="pos-note" className="text-xs font-medium text-muted-foreground">Nota (opcional)</Label>
            <Textarea
              id="pos-note"
              value={note}
              onChange={(e) => onNote(e.target.value)}
              placeholder="Ej: entregar en bolsa aparte"
              maxLength={280}
              rows={2}
              className="min-h-0 resize-none"
            />
          </div>

        </div>
      </CardContent>
      {/* Cobrar fuera de la zona con scroll: siempre visible aunque el ticket sea largo. */}
      <div className="border-t p-4">
        <Button
          type="button"
          className="w-full gap-2"
          disabled={lines.length === 0}
          onClick={onCheckout}
          title="Cobrar (F2 o Ctrl+Enter)"
        >
          <Banknote className="h-4 w-4" aria-hidden="true" />
          Cobrar
          {totals.length > 0 && (
            <span className="tabular-nums">· {totals.map((t) => formatCatalogPrice(t.amount, t.currency)).join(' + ')}</span>
          )}
          <kbd className="ml-1 hidden rounded border border-primary-foreground/40 px-1 text-xs font-medium lg:inline">F2</kbd>
        </Button>
      </div>
    </Card>
  )
}

/* ── Barra inferior fija (móvil/tablet vertical) ──────────────────────────
   Va sobre la navegación flotante (--bottom-nav-clearance, definida en index.css). Con la pastilla
   «Sin conexión» visible (misma franja) se sube 2.5rem para no taparla. */

function MobileTicketBar({ lines, totals, online, onOpenTicket, onCheckout }) {
  const count = ticketItemCount(lines)
  const totalText = totals.map((t) => formatCatalogPrice(t.amount, t.currency)).join(' + ')
  return (
    <div
      className={`pointer-events-none fixed inset-x-0 z-30 px-3 lg:hidden ${online ? 'bottom-[calc(var(--bottom-nav-clearance)-1.25rem)]' : 'bottom-[calc(var(--bottom-nav-clearance)+1.25rem)]'}`}
    >
      <div className="pointer-events-auto mx-auto flex max-w-md items-center gap-2 rounded-2xl border bg-card/95 p-2 shadow-lg backdrop-blur">
        <button
          type="button"
          onClick={onOpenTicket}
          aria-label={`Ver ticket, ${count} ${count === 1 ? 'artículo' : 'artículos'}, total ${totalText}`}
          className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl px-2 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Receipt className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              {count} {count === 1 ? 'artículo' : 'artículos'}
              <ChevronUp className="h-3 w-3" aria-hidden="true" />
            </span>
            <span className="block truncate text-sm font-bold tabular-nums">{totalText}</span>
          </span>
        </button>
        <Button type="button" className="shrink-0 gap-2 px-5" onClick={onCheckout}>
          <Banknote className="h-4 w-4" aria-hidden="true" />
          Cobrar
        </Button>
      </div>
    </div>
  )
}

/* ── Cobro (Fase 3) ───────────────────────────────────────────────────── */

const METHODS = [
  { id: 'cash', label: 'Efectivo' },
  { id: 'transfer', label: 'Transferencia' },
  { id: 'other', label: 'Otro' },
]

function AccountSelect({ id, label, currency, accounts, value, onChange }) {
  return (
    <div className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)] items-center gap-2">
      <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">{label}</Label>
      <select
        id={id}
        className="h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        value={String(value ?? '')}
        onChange={(e) => onChange(currency, e.target.value)}
      >
        <option value="">Automática (Efectivo {currency})</option>
        {accounts.filter((a) => a.currency_code === currency).map((a) => (
          <option key={a.id} value={a.id}>{a.name}</option>
        ))}
      </select>
    </div>
  )
}

function CheckoutDialog({
  open, busy, totals, accounts, accountFor, onAccount, customer, fx, online, onClose, onConfirm,
}) {
  const [method, setMethod] = useState('cash')
  const [proof, setProof] = useState(null) // comprobante de transferencia ya comprimido
  const [label, setLabel] = useState('')
  const [received, setReceived] = useState({}) // { [moneda]: texto }
  // Moneda con la que paga el cliente: null = cada moneda del ticket en la suya (flujo clásico).
  const [payCur, setPayCur] = useState(() => (totals.length === 1 ? totals[0].currency : null))
  const [tenderedText, setTenderedText] = useState('')
  // Cobros múltiples (F3a): varias monedas/métodos en un mismo ticket.
  const [multi, setMulti] = useState(false)
  const [rows, setRows] = useState([])
  const [changeCur, setChangeCur] = useState('')

  const rates = fx?.cup_per_unit
  // Solo se ofrecen monedas con tasa de hoy (para convertir hace falta la del ticket y la de pago).
  const payOptions = (fx?.currencies || []).filter((c) => cupPerUnit(c, rates) !== null)
  const cross = method === 'cash' && isCrossPayment(totals, payCur)
  const xp = cross ? crossPayment({ totals, rates, payCurrency: payCur, tenderedText }) : null
  // Lo que debe entregar el cliente si paga TODO el ticket en la moneda elegida (redondeado hacia arriba).
  const due = xp && xp.rate !== null && xp.totalCup !== null ? exactTender(xp.totalCup, xp.rate) : null

  const calc = totals.map(({ currency, amount }) => ({
    currency, amount, ...changeFor(amount, received[currency]),
  }))
  const multiCurrencies = [...new Set([...totals.map((t) => t.currency), ...payOptions])]
  const alloc = multi
    ? allocatePayments({
        totals,
        payments: rows.map((r) => ({ ...r, hasProof: Boolean(r.proof) })),
        rates,
        changeCurrency: changeCur,
      })
    : null
  const startMulti = () => {
    const first = totals[0]
    setRows([newPaymentRow({ currency: first?.currency || 'CUP', amountText: first ? String(first.amount) : '' })])
    setChangeCur('')
    setMulti(true)
  }
  const cashOk = multi ? alloc.valid : method === 'other'
    || (method === 'transfer' ? Boolean(proof) && online : (cross ? xp.valid : calc.every((c) => c.valid)))
  // Foco en el campo de lo que entrega el cliente (con el cursor activo) al abrir el cobro,
  // al cambiar de método o de moneda de pago.
  const firstCurrency = totals[0]?.currency
  useEffect(() => {
    if (!open || method !== 'cash' || multi) return undefined
    const id = cross ? 'pos-tendered' : `pos-received-${firstCurrency}`
    const t = setTimeout(() => {
      const el = document.getElementById(id)
      if (el) { el.focus(); el.select?.() }
    }, 60)
    return () => clearTimeout(t)
  }, [open, method, multi, cross, payCur, firstCurrency])

  const confirm = () => onConfirm(multi ? {
    multi: {
      rows,
      change: alloc.change,
      changeCurrency: changeCur || null,
    },
  } : {
    method,
    label,
    proof: method === 'transfer' ? proof : null,
    received: method === 'cash' && !cross
      ? Object.fromEntries(calc.map((c) => [c.currency, { received: c.received, change: c.change }]))
      : {},
    cross: cross
      ? { currency: payCur, tendered: xp.tendered, rate: xp.rate, totalCup: xp.totalCup, changeCup: xp.changeCup }
      : null,
  })

  const choosePayCur = (code) => { setPayCur(code); setTenderedText('') }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose() }}>
      <DialogContent className="max-h-[92dvh] max-w-md overflow-y-auto" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Cobrar venta</DialogTitle>
          <DialogDescription>
            {customer ? `Cliente: ${customer.name}` : 'Venta de mostrador, sin cliente.'}
          </DialogDescription>
        </DialogHeader>

        {multi ? (
          <MultiPaymentEditor
            totals={totals}
            rows={rows}
            onRows={setRows}
            rates={rates}
            currencies={multiCurrencies}
            online={online}
            busy={busy}
            alloc={alloc}
            changeCurrency={changeCur}
            onChangeCurrency={setChangeCur}
          />
        ) : (
        <>
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1" role="radiogroup" aria-label="Método de pago">
          {METHODS.map((m) => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={method === m.id}
              onClick={() => setMethod(m.id)}
              className={`h-10 rounded-md text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${method === m.id ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {method === 'transfer' && (
          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">
              Foto del comprobante <span className="text-destructive">*</span>
            </p>
            {online ? (
              <ProofCapture
                onChange={setProof}
                disabled={busy}
                label="Tomar foto del comprobante"
                hint="Pídele al cliente la confirmación de su transferencia y fotografíala. Es obligatoria."
              />
            ) : (
              <p className="rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-sm text-muted-foreground">
                Sin conexión no se puede adjuntar el comprobante. Cobra en efectivo u otro método, o espera a tener conexión.
              </p>
            )}
          </div>
        )}

        {method === 'other' && (
          <div className="space-y-1.5">
            <Label htmlFor="pos-pay-label" className="text-xs font-medium text-muted-foreground">
              ¿Con qué pagó? (opcional)
            </Label>
            <Input
              id="pos-pay-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Ej: Transfermóvil, tarjeta…"
              maxLength={60}
              className="h-10"
              autoComplete="off"
            />
          </div>
        )}

        {method === 'cash' && payOptions.length > 1 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">El cliente paga con</p>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Moneda con la que paga el cliente">
              {totals.length > 1 && (
                <button
                  type="button"
                  role="radio"
                  aria-checked={payCur === null}
                  onClick={() => choosePayCur(null)}
                  className={`h-9 rounded-full border px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${payCur === null ? 'border-primary bg-primary text-primary-foreground' : 'bg-background text-muted-foreground hover:text-foreground'}`}
                >
                  Según ticket
                </button>
              )}
              {payOptions.map((code) => (
                <button
                  key={code}
                  type="button"
                  role="radio"
                  aria-checked={payCur === code}
                  onClick={() => choosePayCur(code)}
                  className={`h-9 min-w-14 rounded-full border px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${payCur === code ? 'border-primary bg-primary text-primary-foreground' : 'bg-background text-muted-foreground hover:text-foreground'}`}
                >
                  {code}
                </button>
              ))}
            </div>
          </div>
        )}

        {cross ? (
          <div className="space-y-3 rounded-xl border bg-muted/30 p-3">
            <div className="space-y-1">
              {/* Desglose del ticket por moneda; las que no son la de pago, con su equivalente. */}
              {totals.map(({ currency, amount }) => {
                const inPay = currency !== payCur && xp.rate !== null
                  ? (amount * (cupPerUnit(currency, rates) ?? 0)) / xp.rate
                  : null
                return (
                  <div key={currency} className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="text-muted-foreground">Productos en {currency}</span>
                    <span className="text-right tabular-nums">
                      <span className="font-semibold">{formatCatalogPrice(amount, currency)}</span>
                      {inPay !== null && (
                        <span className="block text-xs text-muted-foreground">
                          ≈ {formatCatalogPrice(inPay, payCur)}
                        </span>
                      )}
                    </span>
                  </div>
                )
              })}
              <div className="flex items-baseline justify-between gap-3 border-t pt-1.5">
                <span className="text-sm font-medium text-muted-foreground">Total a pagar en {payCur}</span>
                <span className="text-xl font-extrabold tabular-nums">
                  {due === null ? '—' : formatCatalogPrice(due, payCur)}
                </span>
              </div>
              {payCur !== 'CUP' && xp.totalCup !== null && (
                <p className="text-xs text-muted-foreground">
                  Equivale a {formatCatalogPrice(xp.totalCup, 'CUP')}
                </p>
              )}
              {xp.rate !== null && payCur !== 'CUP' && (
                <p className="text-xs text-muted-foreground">
                  Tasa de hoy: 1 {payCur} = {formatCatalogPrice(xp.rate, 'CUP')}
                </p>
              )}
            </div>

            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
              <Input
                id="pos-tendered"
                aria-label={`Importe que entrega el cliente en ${payCur}`}
                value={tenderedText}
                onChange={(e) => setTenderedText(e.target.value)}
                placeholder={`Entrega el cliente (${payCur})`}
                inputMode="decimal"
                autoComplete="off"
                className="h-11 text-base tabular-nums"
              />
              <Button
                type="button"
                variant="outline"
                
                disabled={xp.rate === null || xp.totalCup === null}
                onClick={() => setTenderedText(String(exactTender(xp.totalCup, xp.rate) ?? ''))}
              >
                Exacto
              </Button>
            </div>

            {xp.tendered !== null && (
              <p className="text-xs tabular-nums text-muted-foreground">
                Equivale a {formatCatalogPrice(xp.tenderedCup, 'CUP')}
              </p>
            )}

            <div
              className={`flex items-baseline justify-between gap-3 rounded-lg px-3 py-2 text-sm font-semibold tabular-nums ${xp.error === 'short' || xp.error === 'rate' ? 'bg-destructive/10 text-destructive' : xp.changeCup > 0 ? 'bg-success/10 text-success' : 'bg-muted text-muted-foreground'}`}
              aria-live="polite"
            >
              {xp.error === 'rate' ? (
                <span>Falta la tasa de hoy</span>
              ) : xp.error === 'amount' ? (
                <span>Indica cuánto entrega el cliente</span>
              ) : xp.error === 'short' ? (
                <>
                  <span>Faltan</span>
                  <span>{formatCatalogPrice(xp.shortCup, 'CUP')}</span>
                </>
              ) : (
                <>
                  <span>Vuelto en CUP</span>
                  <span>{formatCatalogPrice(xp.changeCup, 'CUP')}</span>
                </>
              )}
            </div>

            <div className="space-y-2">
              {[...new Set([payCur, ...totals.map((t) => t.currency), ...(xp.changeCup > 0 ? ['CUP'] : [])])].map((cur) => (
                <AccountSelect
                  key={cur}
                  id={`pos-account-${cur}`}
                  label={cur === payCur ? `Entra en (${cur})` : cur === 'CUP' && xp.changeCup > 0 ? 'Caja CUP (vuelto)' : `Caja ${cur}`}
                  currency={cur}
                  accounts={accounts}
                  value={accountFor(cur)}
                  onChange={onAccount}
                />
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {calc.map((c) => (
              <div key={c.currency} className="space-y-2 rounded-xl border bg-muted/30 p-3">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-sm font-medium text-muted-foreground">Total {c.currency}</span>
                  <span className="text-xl font-extrabold tabular-nums">{formatCatalogPrice(c.amount, c.currency)}</span>
                </div>

                {method === 'cash' && (
                  <>
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                      <Input
                        id={`pos-received-${c.currency}`}
                        aria-label={`Importe recibido en ${c.currency}`}
                        value={received[c.currency] ?? ''}
                        onChange={(e) => setReceived((prev) => ({ ...prev, [c.currency]: e.target.value }))}
                        placeholder="Importe recibido"
                        inputMode="decimal"
                        autoComplete="off"
                        className="h-11 text-base tabular-nums"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        
                        onClick={() => setReceived((prev) => ({ ...prev, [c.currency]: String(c.amount) }))}
                      >
                        Exacto
                      </Button>
                    </div>
                    <div
                      className={`flex items-baseline justify-between gap-3 rounded-lg px-3 py-2 text-sm font-semibold tabular-nums ${!c.valid ? 'bg-destructive/10 text-destructive' : c.change > 0 ? 'bg-success/10 text-success' : 'bg-muted text-muted-foreground'}`}
                      aria-live="polite"
                    >
                      {!c.valid ? (
                        <>
                          <span>{c.received === null ? 'Importe no válido' : 'Faltan'}</span>
                          {c.received !== null && <span>{formatCatalogPrice(c.short, c.currency)}</span>}
                        </>
                      ) : (
                        <>
                          <span>Cambio</span>
                          <span>{formatCatalogPrice(c.change, c.currency)}</span>
                        </>
                      )}
                    </div>
                  </>
                )}

                {method === 'transfer' ? (
                  <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
                    Entra en la caja de <strong>transferencia</strong> ({c.currency}), no en efectivo.
                  </p>
                ) : (
                  <AccountSelect
                    id={`pos-account-${c.currency}`}
                    label="Entra en"
                    currency={c.currency}
                    accounts={accounts}
                    value={accountFor(c.currency)}
                    onChange={onAccount}
                  />
                )}
              </div>
            ))}
          </div>
        )}
        </>
        )}

        {/* Un solo cobro sigue siendo lo normal; combinar es opcional (varias monedas o métodos). */}
        <Button
          type="button"
          variant="ghost"
          className="h-9 w-full text-sm text-muted-foreground"
          disabled={busy}
          onClick={() => (multi ? setMulti(false) : startMulti())}
        >
          {multi ? 'Volver al cobro simple' : 'Combinar varios cobros (monedas o métodos)'}
        </Button>

        <div className="grid gap-2 sm:grid-cols-2">
          <Button type="button" variant="outline"  disabled={busy} onClick={onClose}>
            Volver al ticket
          </Button>
          <Button type="button" className="gap-2" disabled={busy || !cashOk} onClick={confirm}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
            {busy ? 'Cobrando…' : 'Confirmar cobro'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function ReceiptDialog({ receipt, onClose }) {
  const [pdfBusy, setPdfBusy] = useState(false)
  if (!receipt) return null

  const shareWhatsApp = () => {
    // Número del cliente si lo hay; si no, el WhatsApp definido en la info de la tienda.
    const phone = receipt.customerPhone || receipt.storeWhatsapp
    window.open(whatsappShareUrl(receiptText(receipt), phone), '_blank', 'noopener,noreferrer')
  }
  const savePdf = async () => {
    setPdfBusy(true)
    try {
      await downloadPosReceiptPdf(receipt)
    } catch (err) {
      notify.error(err?.message || 'No se pudo generar el PDF')
    } finally {
      setPdfBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-w-md">
        <DialogHeader className="items-center text-center sm:text-center">
          {receipt.pending ? (
            <div className="mb-1 flex h-12 w-12 items-center justify-center rounded-full bg-warning/10">
              <CloudOff className="h-7 w-7 text-warning" aria-hidden="true" />
            </div>
          ) : (
            <div className="mb-1 flex h-12 w-12 items-center justify-center rounded-full bg-success/10">
              <CheckCircle2 className="h-7 w-7 text-success" aria-hidden="true" />
            </div>
          )}
          <DialogTitle>{receipt.pending ? 'Venta guardada sin conexión' : 'Venta cobrada'}</DialogTitle>
          <DialogDescription>
            {receipt.pending ? (
              <>Ticket <span className="font-semibold text-foreground">PENDIENTE</span></>
            ) : (
              <>Venta <span className="font-semibold text-foreground">{folioShortNumber(receipt.folio)}</span> · {receiptFolio(receipt)}</>
            )}
            {receipt.customerName ? ` · ${receipt.customerName}` : ''}
          </DialogDescription>
        </DialogHeader>

        {receipt.pending && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-xl border border-warning/40 border-l-4 border-l-warning bg-warning/5 px-3 py-2.5 text-sm"
          >
            <CloudOff className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            <p className="min-w-0 text-muted-foreground">
              <span className="font-semibold text-warning">Pendiente de sincronizar.</span>{' '}
              El folio, el ingreso y el stock se confirman al volver la conexión. Si no hubiera
              stock suficiente, te avisaremos para que la regularices.
            </p>
          </div>
        )}

        <ul className="max-h-48 divide-y overflow-y-auto rounded-xl border text-sm">
          {receipt.lines.map((l, i) => (
            <li key={`${l.name}-${i}`} className="flex items-start justify-between gap-3 px-3 py-2">
              <span className="min-w-0">
                <span className="line-clamp-2 font-medium">{l.name}</span>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {formatLineQty(l)} × {formatCatalogPrice(l.unit_price, l.currency)}
                </span>
              </span>
              <span className="shrink-0 font-semibold tabular-nums">{formatCatalogPrice(l.amount, l.currency)}</span>
            </li>
          ))}
        </ul>

        <div className="space-y-2 rounded-xl bg-muted/40 px-3 py-2.5">
          {receipt.loyalty && (
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-border/60 pb-2">
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-success">
                <BadgePercent className="h-4 w-4" aria-hidden="true" />
                {receipt.loyalty.groupName ? `Cliente ${receipt.loyalty.groupName}` : 'Cliente'} · −{receipt.loyalty.pct} %
              </span>
              {receipt.loyalty.discount?.length > 0 && (
                <span className="text-xs font-medium text-success tabular-nums">
                  −{receipt.loyalty.discount.map((d) => formatCatalogPrice(d.amount, d.currency)).join(' · ')}
                </span>
              )}
            </div>
          )}
          {receipt.totals.map((t) => (
            <div key={t.currency} className="space-y-1">
              <div className="flex items-baseline justify-between gap-3 font-extrabold tabular-nums">
                <span className="text-sm font-medium text-muted-foreground">Total {t.currency}</span>
                <span>{formatCatalogPrice(t.amount, t.currency)}</span>
              </div>
              {!receipt.cross && receipt.method === 'cash' && t.received != null && t.received > t.amount && (
                <div className="flex items-baseline justify-between gap-3 text-sm tabular-nums">
                  <span className="text-muted-foreground">Recibido {formatCatalogPrice(t.received, t.currency)}</span>
                  <span className="font-bold text-success">Cambio {formatCatalogPrice(t.change, t.currency)}</span>
                </div>
              )}
            </div>
          ))}
          {receipt.cross && (
            <div className="space-y-1 border-t pt-2 text-sm tabular-nums">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-muted-foreground">Total en CUP</span>
                <span className="font-semibold">{formatCatalogPrice(receipt.cross.totalCup, 'CUP')}</span>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-muted-foreground">Pagó · 1 {receipt.cross.payCurrency} = {formatCatalogPrice(receipt.cross.rate, 'CUP')}</span>
                <span className="font-semibold">{formatCatalogPrice(receipt.cross.tendered, receipt.cross.payCurrency)}</span>
              </div>
              <div className="flex items-baseline justify-between gap-3 font-bold text-success">
                <span>Vuelto en CUP</span>
                <span>{formatCatalogPrice(receipt.cross.changeCup, 'CUP')}</span>
              </div>
            </div>
          )}
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <Button type="button" variant="outline" className="gap-2" onClick={shareWhatsApp}>
            <MessageCircle className="h-4 w-4" aria-hidden="true" />
            WhatsApp
          </Button>
          <Button type="button" variant="outline" className="gap-2" disabled={pdfBusy} onClick={savePdf}>
            {pdfBusy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <FileDown className="h-4 w-4" aria-hidden="true" />}
            Imprimir / PDF
          </Button>
        </div>
        <Button type="button" className="w-full" onClick={onClose}>Nueva venta</Button>
      </DialogContent>
    </Dialog>
  )
}

export default function MostradorPage() {
  const { businessId } = useBusiness()
  const { isOwner, hasPermission } = usePermissions()
  const { subscription } = useSubscription()
  const [search, setSearch] = useState('')
  const [scan, setScan] = useState('')
  const [cart, setCart] = useState({}) // { [productId]: cantidad }
  const [customer, setCustomer] = useState(null) // { id, name } | null
  const [note, setNote] = useState('')
  const [accountOverride, setAccountOverride] = useState({}) // { [moneda]: id | '' }
  const [checkout, setCheckout] = useState(null) // { uuid } mientras el cobro está abierto
  const [paying, setPaying] = useState(false)
  const [receipt, setReceipt] = useState(null)
  const [shiftOpen, setShiftOpen] = useState(false)
  const scanRef = useRef(null)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [ticketSheetOpen, setTicketSheetOpen] = useState(false)
  const searchRef = useRef(null)
  const compact = useIsMobile(1024) // por debajo de lg: ticket en hoja + barra fija
  const [weightFor, setWeightFor] = useState(null) // producto a granel cuya cantidad se está pidiendo

  // Pistola lectora: el cursor vive siempre en «Escanear código». Con ratón/teclado se enfoca al
  // entrar; y si la pistola «teclea» con el foco en otro lado (sin un campo ni diálogo abierto),
  // el primer carácter lleva el foco al campo de escaneo para no perder el código.
  useEffect(() => {
    if (window.matchMedia?.('(pointer: fine)').matches) scanRef.current?.focus()
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return
      const el = document.activeElement
      const tag = el?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return
      if (document.querySelector('[role="dialog"]')) return
      scanRef.current?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  const queryClient = useQueryClient()
  const { ensureTodayFx } = useFxGate()
  const online = useOnlineStatus()
  const queuedSales = usePendingPosSales()
  // Las variables son serializables y el mutationFn vive en offline/mutationDefaults: así la cola
  // sobrevive a una recarga y se reanuda sola al reconectar (mismo outbox que Finanzas).
  // Cobro en línea: sin reintentos (si falla por red se pasa a la cola al momento, sin dejar el botón esperando).
  const saleMutation = useMutation({ mutationKey: POS_SALE_CREATE_KEY, retry: false })
  // Cobro sin conexión: hereda los reintentos de red de los defaults y queda en cola.
  const queueMutation = useMutation({ mutationKey: POS_SALE_CREATE_KEY })

  // Mostrador: planes Negocio (premium) y Élite (ultra). El Sitio Web sigue siendo solo Élite.
  const canUsePos = isPaidPlanId(subscription?.plan_id)

  // Una sola lectura acotada por pos.use (un Cajero no tiene SELECT directo sobre products/accounts).
  const contextQuery = useQuery({
    queryKey: ['pos-context', businessId],
    queryFn: () => getPosContext(todayLocalIso()),
    enabled: Boolean(businessId && canUsePos),
  })
  // Tasas del día (CUP por 1 unidad) que el servidor lee por el Cajero: él no lee exchange_rates.
  const fx = contextQuery.data?.fx
  // Sin red el cobro en otra moneda solo es fiable con la tasa de HOY ya guardada; si la copia local
  // es de otro día se oculta (el servidor convertiría con otra tasa que la del comprobante).
  const fxForCheckout = useMemo(
    () => (!online && fx && fx.date !== todayLocalIso() ? { ...fx, currencies: [] } : fx),
    [online, fx],
  )
  const accounts = useMemo(() => contextQuery.data?.accounts || [], [contextQuery.data])
  const incomeAccounts = contextQuery.data?.income_accounts

  const products = useMemo(() => contextQuery.data?.products || [], [contextQuery.data])
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    if (!term) return products
    return products.filter((p) => (
      (p.name || '').toLowerCase().includes(term) || (p.category || '').toLowerCase().includes(term)
    ))
  }, [products, search])

  // Fidelización (solo Élite): el cliente elegido puede tener un grupo con % de descuento. Los grupos
  // se leen una vez (se cachean, así el descuento también funciona sin conexión para el ticket abierto).
  const isElite = subscription?.plan_id === 'ultra'
  const groupsQuery = useQuery({
    queryKey: ['loyalty-groups', businessId],
    queryFn: () => listGroups(businessId),
    enabled: Boolean(businessId && canUsePos && isElite),
    staleTime: 60_000,
    retry: false,
    meta: { silent: true },
  })
  const loyaltyGroup = useMemo(
    () => (isElite && customer?.loyalty_group_id ? resolveGroup(customer.loyalty_group_id, groupsQuery.data || []) : null),
    [isElite, customer, groupsQuery.data],
  )
  const loyaltyPct = discountPctOf(loyaltyGroup)

  const lines = useMemo(() => applyLoyaltyToLines(buildLines(cart, products), loyaltyPct), [cart, products, loyaltyPct])
  const totals = useMemo(() => totalsByCurrency(lines), [lines])
  const loyaltyDiscount = useMemo(() => loyaltyDiscountTotals(lines), [lines])
  // Info de fidelización para ticket y comprobante (solo si hay descuento aplicado).
  const loyalty = loyaltyGroup
    ? { groupName: recognitionLabel(loyaltyGroup), pct: loyaltyPct, discount: loyaltyDiscount }
    : null
  const qtyById = useMemo(() => Object.fromEntries(lines.map((l) => [l.productId, l.quantity])), [lines])

  // Caja de cualquier moneda (también la de pago y la del vuelto, que pueden no estar en el ticket).
  const accountFor = (currency) => (
    accountOverride[currency] ?? defaultAccountId(currency, accounts, incomeAccounts) ?? ''
  )
  const setAccount = (currency, id) => setAccountOverride((prev) => ({ ...prev, [currency]: id }))

  const setQty = (product, qty) => setCart((prev) => setLineQty(prev, product, qty))

  const confirmWeight = (product, qty) => {
    setQty(product, qty)
    setWeightFor(null)
    if (window.matchMedia?.('(pointer: fine)').matches) scanRef.current?.focus()
  }

  const addProduct = (product) => {
    const max = maxQty(product)
    if (max <= 0) { notify.error(`${product.name} está agotado`); return false }
    // A granel (kg, lb, litro): se pide el peso en una ventanita; no se suma de 1 en 1.
    if (isMeasureProduct(product)) { setWeightFor(product); return false }
    if ((qtyById[product.id] || 0) >= max) {
      notify.info(`Ya añadiste todo el stock de ${product.name}`)
      return false
    }
    setCart((prev) => setLineQty(prev, product, (prev[product.id] || 0) + 1))
    return true
  }

  const submitScan = (value = scan) => {
    const code = String(value).trim()
    if (!code) return
    const product = findProductByCode(products, code)
    if (!product) {
      notify.error('No se encontró un producto único con ese código', { description: code })
    } else if (addProduct(product)) {
      notify.success(`${product.name} añadido`)
    }
    setScan('')
    if (!cameraOpen) scanRef.current?.focus()
  }

  const clearTicket = () => {
    setCart({})
    setCustomer(null)
    setNote('')
    setAccountOverride({})
  }

  // El uuid del ticket se fija al abrir el cobro: un reintento tras un fallo de red
  // reutiliza el mismo y la RPC no duplica la venta.
  const openCheckout = () => {
    if (lines.length === 0) return
    setTicketSheetOpen(false)
    setCheckout({ uuid: crypto.randomUUID() })
  }

  // Atajos de escritorio. Se leen vía ref para no re-registrar el listener en cada render.
  const shortcutRef = useRef(null)
  shortcutRef.current = { openCheckout, hasLines: lines.length > 0 }
  useEffect(() => {
    const onKey = (e) => {
      const action = posShortcut(e)
      if (!action) return
      // Con un diálogo abierto (cobro, peso, comprobante, cámara) no se actúa sobre la pantalla de debajo.
      if (document.querySelector('[role="dialog"]')) return
      e.preventDefault()
      if (action === 'checkout') { if (shortcutRef.current.hasLines) shortcutRef.current.openCheckout() }
      else if (action === 'search') searchRef.current?.focus()
      else scanRef.current?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  // Enter en «Buscar producto»: si queda un solo resultado, lo añade (el flujo del teclado).
  const submitSearch = () => {
    if (filtered.length !== 1) return
    if (addProduct(filtered[0])) setSearch('')
  }

  const proofUploadRef = useRef({ uuid: null, url: null }) // un reintento no re-sube la foto
  const multiProofRef = useRef({ uuid: null, urls: {} }) // ídem, una foto por cobro (cobros múltiples)

  const confirmPayment = async ({ method: pickedMethod, label: pickedLabel, received = {}, cross = null, proof, multi = null }) => {
    if (!checkout || paying) return
    setPaying(true)
    try {
      const offline = !onlineManager.isOnline()
      // «Transferencia» viaja como método 'other' + etiqueta + comprobante adjunto.
      const isTransfer = pickedMethod === 'transfer'
      const method = isTransfer ? 'other' : pickedMethod
      const label = isTransfer ? 'Transferencia' : pickedLabel
      let proofUrl = null
      let payments = null
      if (multi) {
        const needsProof = multi.rows.filter((r) => r.method === 'transfer')
        if (needsProof.length && offline) { notify.error('Sin conexión no se puede adjuntar el comprobante'); return }
        if (multiProofRef.current.uuid !== checkout.uuid) multiProofRef.current = { uuid: checkout.uuid, urls: {} }
        for (const r of needsProof) {
          if (!r.proof) { notify.error('Falta la foto del comprobante'); return }
          if (!multiProofRef.current.urls[r.id]) {
            multiProofRef.current.urls[r.id] = await uploadPaymentProof({ businessId, blob: r.proof.blob, ext: r.proof.ext, type: r.proof.type })
          }
        }
        payments = multi.rows.map((r) => ({
          method: r.method,
          currency: r.currency,
          amount: parseAmount(r.amountText),
          proofUrl: r.method === 'transfer' ? multiProofRef.current.urls[r.id] : null,
        }))
      } else if (isTransfer) {
        if (offline) { notify.error('Sin conexión no se puede adjuntar el comprobante'); return }
        if (!proof) { notify.error('Falta la foto del comprobante'); return }
        if (proofUploadRef.current.uuid !== checkout.uuid) {
          proofUploadRef.current = {
            uuid: checkout.uuid,
            url: await uploadPaymentProof({ businessId, blob: proof.blob, ext: proof.ext, type: proof.type }),
          }
        }
        proofUrl = proofUploadRef.current.url
      }
      // Sin conexión no hay gate de tasa ni refetch (quedarían esperando la red): cobrar en la moneda
      // del ticket no necesita tasa, y el cobro cruzado ya va acotado a la tasa de hoy guardada.
      if (!offline) {
        // Tasa del día. El titular puede fijarla en el momento (modal); un miembro (Cajero) no lee
        // exchange_rates, así que se comprueba con lo que el servidor devolvió en el contexto del POS.
        if (isOwner) {
          const fxOk = await ensureTodayFx({ reasonKey: 'pos_sale' })
          if (!fxOk) return
          await contextQuery.refetch()
        } else if ((fx?.missing || []).length > 0) {
          notify.error(
            `Falta la tasa de hoy (${fx.missing.join(', ')}). Pídele al titular del negocio que la registre antes de continuar.`,
          )
          return
        }
      }
      const args = {
        ...buildCounterSaleArgs({
          cross,
          lines,
          customer,
          note,
          method,
          label,
          received: Object.fromEntries(Object.entries(received).map(([c, v]) => [c, v.received])),
          accountOverride,
          localDate: todayLocalIso(),
          clientUuid: checkout.uuid,
          proofUrl,
          payments,
          changeCurrency: multi?.changeCurrency,
        }),
        // Para poder explicar qué venta falló si el servidor la rechaza al sincronizar.
        summary: buildPosSaleSummary(lines, totals),
        // Detalle legible del ticket para la bandeja de ventas rechazadas (no lo usa la RPC).
        ticket: {
          lines: lines.map((l) => ({
            name: l.name, quantity: l.quantity, stock_unit: l.stock_unit, unit_price: l.unit_price, currency: l.currency, amount: l.amount,
          })),
          totals,
        },
      }

      let result = null
      let queued = offline
      if (offline) {
        queueMutation.mutate({ ...args, offline: true })
      } else {
        try {
          result = await saleMutation.mutateAsync(args)
        } catch (err) {
          if (!isNetworkError(err)) throw err
          // «En línea» pero sin Internet real: se pasa a la cola con el MISMO client_uuid. Si la
          // primera petición sí llegó al servidor, el reintento es idempotente (no duplica).
          markOffline()
          queued = true
          queueMutation.mutate({ ...args, offline: true })
        }
      }

      const doc = buildReceipt({
        folio: result?.folio,
        lines,
        totals,
        paid: received,
        payments: payments ? payments.map((p) => ({ method: p.method, currency: p.currency, amount: p.amount })) : null,
        changeGiven: payments
          ? (queued
            ? multi.change
            : (result?.change_given ? { currency: result.change_given.currency, amount: Number(result.change_given.amount) } : null))
          : null,
        method,
        label,
        customer,
        loyalty,
        note,
        businessName: contextQuery.data?.business_name,
        storeWhatsapp: contextQuery.data?.store_whatsapp,
        pending: queued,
        // En línea el servidor es quien convierte: se muestra SU total en CUP, tasa y vuelto.
        // En cola se muestra el cálculo local (provisional; el servidor lo recalcula al sincronizar).
        cross: queued
          ? (cross
            ? {
                payCurrency: cross.currency,
                tendered: cross.tendered,
                rate: cross.rate,
                totalCup: cross.totalCup,
                changeCup: cross.changeCup,
              }
            : null)
          : (result?.cross?.pay_currency
            ? {
                payCurrency: result.cross.pay_currency,
                tendered: Number(result.cross.pay_tendered),
                rate: Number(result.cross.cup_per_pay_unit),
                totalCup: Number(result.cross.total_cup),
                changeCup: Number(result.cross.change_cup),
              }
            : null),
      })
      setReceipt({ ...doc, customerPhone: customer?.phone || '' })
      setCheckout(null)
      clearTicket()
      if (queued) {
        // Sin servidor no se valida el stock: se descuenta del catálogo local para no revender lo mismo.
        applyOptimisticPosStock(queryClient, businessId, args.items)
        notifyOfflineQueued('Venta')
      }
      // En línea, las vistas que toca la venta (stock, finanzas, cajas, turno) las refresca el onSuccess
      // de mutationDefaults — el mismo camino que sigue la venta al sincronizarse desde la cola.
    } catch (err) {
      // Sin tasa / sin conexión el gate ya avisó con su propio mensaje.
      if (err?.message !== 'FX_OFFLINE' && err?.message !== 'FX_OWNER_REQUIRED') {
        notify.error(getSupabaseErrorMessage(err))
      }
      // Stock cambiado desde otro sitio: recarga el catálogo para ver lo real.
      if (err?.code === '23514' || err?.code === 'P0001' || err?.code === 'P0002') {
        queryClient.invalidateQueries({ queryKey: ['pos-context', businessId] })
      }
    } finally {
      setPaying(false)
    }
  }

  if (!canUsePos) return <MostradorUpsell />

  const ticketProps = {
    lines,
    totals,
    loyalty,
    onQty: setQty,
    onWeight: setWeightFor,
    onClear: clearTicket,
    businessId,
    customer,
    onCustomer: setCustomer,
    canPickCustomer: isOwner || hasPermission('finanzas.view'),
    canCreateCustomer: online && (isOwner || hasPermission('finanzas.create')),
    note,
    onNote: setNote,
    onCheckout: openCheckout,
  }

  return (
    <div className={`space-y-4 animate-in fade-in duration-500 ${compact && lines.length > 0 ? 'pb-20' : ''}`}>
      <div className="flex items-center justify-between gap-3">
        <h1 className="flex min-w-0 items-center gap-3 text-2xl font-bold tracking-tight sm:text-3xl">
          <div className="rounded-lg bg-primary/10 p-2">
            <ShoppingCart className="h-8 w-8 text-primary" aria-hidden="true" />
          </div>
          Mostrador
        </h1>
        <div className="flex shrink-0 items-center gap-2">
          {(isOwner || hasPermission('finanzas.view')) && (
            <Button type="button" variant="outline" size="sm" className="gap-1.5" asChild>
              <Link to="/mostrador/ventas">
                <Receipt className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Ventas</span>
              </Link>
            </Button>
          )}
          {isOwner && (
            <Button type="button" variant="outline" size="sm" className="gap-1.5" asChild>
              <Link to="/mostrador/ajustes">
                <Settings className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Ajustes</span>
              </Link>
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => setShiftOpen(true)}
          >
            <ClipboardList className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Cierre de turno</span>
            <span className="sm:hidden">Turno</span>
          </Button>
        </div>
      </div>

      <PosOfflineBanner online={online} queued={queuedSales} />
      <PosFailedSales online={online} />
      {canUsePos && online && <MostradorCajaNotice accounts={accounts} />}
      {canUsePos && online && <PendingWebOrdersNotice />}

      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start xl:grid-cols-[minmax(0,1fr)_26rem]">
        {/* Catálogo */}
        <section className="min-w-0 space-y-4" aria-label="Productos a la venta">
          <div className="grid grid-cols-1 gap-2 md:grid-cols-12">
            <div className="relative min-w-0 md:col-span-4">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                ref={searchRef}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submitSearch() } }}
                placeholder="Buscar producto o categoría…"
                className="h-11 pl-9 pr-9"
                inputMode="search"
                aria-label="Buscar producto"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Limpiar búsqueda"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-muted"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
            <div className="flex min-w-0 gap-2 md:col-span-8">
            <div className="relative min-w-0 flex-1">
              <ScanBarcode className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                ref={scanRef}
                value={scan}
                onChange={(e) => setScan(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submitScan() } }}
                placeholder="Escanear código y pulsar Enter"
                className="h-11 pl-9"
                autoComplete="off"
                aria-label="Escanear código de barras"
              />
            </div>
              <Button
                type="button"
                variant="outline"
                className="h-11 w-11 shrink-0 p-0"
                onClick={() => setCameraOpen(true)}
                aria-label="Escanear con la cámara"
                title="Escanear con la cámara"
              >
                <Camera className="h-5 w-5" aria-hidden="true" />
              </Button>
            </div>
          </div>

          {contextQuery.isLoading ? (
            <div className="flex h-40 items-center justify-center">
              <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
            </div>
          ) : !contextQuery.data && !online ? (
            <div className="rounded-xl border border-dashed px-4 py-12 text-center">
              <WifiOff className="mx-auto mb-3 h-8 w-8 text-muted-foreground/40" aria-hidden="true" />
              <p className="font-medium text-muted-foreground">Sin conexión y sin catálogo guardado</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Abre el Mostrador una vez con conexión: tus productos quedan guardados para cobrar sin red.
              </p>
            </div>
          ) : contextQuery.isError ? (
            <div className="space-y-2 rounded-xl border border-dashed py-10 text-center">
              <p className="text-sm text-destructive">No se pudieron cargar los productos.</p>
              <Button variant="outline" size="sm" onClick={() => contextQuery.refetch()}>Reintentar</Button>
            </div>
          ) : products.length === 0 ? (
            <div className="rounded-xl border border-dashed px-4 py-12 text-center">
              <ShoppingCart className="mx-auto mb-3 h-8 w-8 text-muted-foreground/40" aria-hidden="true" />
              <p className="font-medium text-muted-foreground">No tienes productos a la venta</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Marca productos como «a la venta» en Almacén para verlos aquí.
              </p>
            </div>
          ) : filtered.length === 0 ? (
            <div className="rounded-xl border border-dashed py-10 text-center text-sm text-muted-foreground">
              No hay productos que coincidan con la búsqueda.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
              {filtered.map((product) => (
                <ProductTile
                  key={product.id}
                  product={product}
                  inTicket={qtyById[product.id] || 0}
                  onAdd={addProduct}
                  onQty={setQty}
                  onWeight={setWeightFor}
                />
              ))}
            </div>
          )}
        </section>

        {/* Ticket: lado a lado y fijo en escritorio (lg+); en móvil vive en la hoja de abajo. */}
        {!compact && <TicketPanel {...ticketProps} />}
      </div>

      {compact && lines.length > 0 && (
        <MobileTicketBar
          lines={lines}
          totals={totals}
          online={online}
          onOpenTicket={() => setTicketSheetOpen(true)}
          onCheckout={openCheckout}
        />
      )}
      {compact && (
        <Sheet open={ticketSheetOpen && lines.length > 0} onOpenChange={setTicketSheetOpen}>
          <SheetContent className="max-h-[90dvh] pb-[env(safe-area-inset-bottom,0px)]">
            <SheetTitle className="sr-only">Ticket de venta</SheetTitle>
            <SheetDescription className="sr-only">Revisa los productos, el cliente y la nota antes de cobrar.</SheetDescription>
            <TicketPanel {...ticketProps} inSheet />
          </SheetContent>
        </Sheet>
      )}

      <CheckoutDialog
        key={checkout?.uuid || 'closed'}
        open={Boolean(checkout)}
        busy={paying}
        totals={totals}
        accounts={accounts}
        accountFor={accountFor}
        onAccount={setAccount}
        customer={customer}
        fx={fxForCheckout}
        online={online}
        onClose={() => setCheckout(null)}
        onConfirm={confirmPayment}
      />
      <WeightDialog
        product={weightFor}
        current={weightFor ? qtyById[weightFor.id] || 0 : 0}
        onClose={() => setWeightFor(null)}
        onConfirm={confirmWeight}
        onRemove={() => { if (weightFor) setQty(weightFor, 0); setWeightFor(null) }}
      />
      <BarcodeScannerDialog
        open={cameraOpen}
        continuous
        onClose={() => { setCameraOpen(false); scanRef.current?.focus() }}
        onDetect={(code) => submitScan(code)}
      />
      <ReceiptDialog receipt={receipt} onClose={() => { setReceipt(null); scanRef.current?.focus() }} />
      <ShiftPanel open={shiftOpen} onOpenChange={setShiftOpen} businessId={businessId} />
    </div>
  )
}
