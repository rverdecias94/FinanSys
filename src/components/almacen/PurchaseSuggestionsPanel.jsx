/* eslint-disable react/prop-types */
import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { format } from 'date-fns'
import { es } from 'date-fns/locale'
import { Crown, MessageCircle, PackageCheck, ShoppingCart } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { ResponsiveListing } from '@/components/common/ResponsiveListing'
import { useBusiness } from '@/context/BusinessContext'
import { useCurrency } from '@/context/CurrencyContext'
import { usePermissions } from '@/context/PermissionContext'
import { useSubscription } from '@/context/SubscriptionContext'
import { getPurchaseSuggestions, savePurchaseCoverDays } from '@/services/almacen'
import { getSupabaseErrorMessage, notify } from '@/services/notifications'
import { buildWhatsappUrl } from '@/lib/paymentRequestMessage'
import { parseCalendarDate } from '@/utils/calendarDate'
import {
  ALL_SUPPLIERS,
  COVER_OPTIONS,
  SOON_DAYS,
  buildPurchaseList,
  buildPurchaseMessage,
  cadenceText,
  filterBySupplier,
  linesToBuy,
  normalizeCoverDays,
  parsePurchaseQty,
  purchaseQtyLabel,
  qtyTextFor,
  supplierOptions,
  totalsByCurrency,
  unitWord,
} from '@/utils/purchaseSuggestions'
import { cn } from '@/lib/utils'

const formatQty = (n) => new Intl.NumberFormat('es-ES', { maximumFractionDigits: 3 }).format(n)

function shortDate(value) {
  const d = parseCalendarDate(value)
  return d ? format(d, 'd MMM', { locale: es }) : ''
}

function StatusBadge({ item }) {
  if (item.status === 'out') return <Badge variant="destructive" className="shrink-0">Agotado</Badge>
  if (item.status === 'low') {
    return <Badge variant="outline" className="shrink-0 border-warning/50 bg-warning/10 text-foreground">En su mínimo</Badge>
  }
  const text = item.daysLeft < 1 ? 'Para menos de 1 día' : `Para ${item.daysLeft} ${item.daysLeft === 1 ? 'día' : 'días'}`
  const soon = item.daysLeft <= SOON_DAYS
  return (
    <Badge variant="outline" className={cn('shrink-0', soon && 'border-warning/50 bg-warning/10 text-foreground')}>
      {text}
    </Badge>
  )
}

function explain(item) {
  const left = item.stock > 0 ? `Quedan ${formatQty(item.stock)} ${unitWord(item.stock, item.unit)}. ` : ''
  if (item.group === 'decide') {
    return item.outQty > 0
      ? `${left}Salieron ${formatQty(item.outQty)} en ${item.outDays} ${item.outDays === 1 ? 'día' : 'días distintos'}: es poco para recomendar una cantidad.`
      : `${left}No tiene salidas recientes para calcular una cantidad.`
  }
  const internal = item.internalQty > 0 ? ` Incluye ${formatQty(item.internalQty)} de uso interno.` : ''
  return `${left}${cadenceText(item)} (${shortDate(item.periodFrom)} a ${shortDate(item.periodTo)}).${internal}`
}

function PurchaseRow({ item, qtyText, onChange, formatCurrency, showSupplier }) {
  const qty = parsePurchaseQty(qtyText, item.unit)
  const invalid = Number.isNaN(qty)
  const fieldId = `buy-${item.id}`
  const unitText = unitWord(qty, item.unit)
  const packText = item.pack && qty > 0 ? purchaseQtyLabel(item, qty) : null
  return (
    <div className="rounded-lg border p-3 sm:flex sm:items-center sm:justify-between sm:gap-4" data-testid="purchase-row">
      <div className="min-w-0 sm:flex-1">
        <div className="flex items-start justify-between gap-2 sm:justify-start">
          <p className="min-w-0 break-words font-medium">{item.name}</p>
          <StatusBadge item={item} />
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {explain(item)}
          {showSupplier && item.supplier ? ` Proveedor: ${item.supplier}.` : ''}
        </p>
      </div>
      <div className="mt-3 sm:mt-0 sm:w-60 sm:shrink-0">
        <div className="flex items-center gap-2">
          <Label htmlFor={fieldId} className="shrink-0 text-sm">Pedir</Label>
          <Input
            id={fieldId}
            aria-label={`Cantidad a pedir de ${item.name}`}
            inputMode="decimal"
            autoComplete="off"
            className="w-20 shrink-0 text-right tabular-nums"
            value={qtyText}
            onChange={(e) => onChange(item.id, e.target.value)}
            aria-invalid={invalid}
            aria-describedby={invalid ? `${fieldId}-err` : undefined}
          />
          <span className="min-w-0 truncate text-sm text-muted-foreground">{unitText}</span>
        </div>
        {invalid ? (
          <p id={`${fieldId}-err`} role="alert" className="mt-1.5 text-xs font-medium text-destructive">Escribe una cantidad válida.</p>
        ) : qty > 0 ? (
          <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted-foreground">
            <span className="tabular-nums">
              {item.unitCost == null ? 'Sin costo guardado' : `≈ ${formatCurrency(item.unitCost * qty, item.currency)}`}
            </span>
            {packText && packText !== `${formatQty(qty)} ${unitText}` && <span>{packText}</span>}
          </div>
        ) : null}
      </div>
    </div>
  )
}

function EliteInvite() {
  return (
    <Card data-testid="purchase-invite">
      <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <ShoppingCart className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          <p className="min-w-0 text-sm">
            <span className="font-medium">Qué comprar.</span>{' '}
            <span className="text-muted-foreground">Con Élite sabes cuánto pedir de cada producto y para cuántos días te alcanza.</span>
          </p>
        </div>
        <Button variant="outline" asChild className="shrink-0">
          <Link to="/cuenta/plan"><Crown className="h-4 w-4" aria-hidden="true" /> Ver Élite</Link>
        </Button>
      </CardContent>
    </Card>
  )
}

/**
 * «Qué comprar»: qué reponer, cuánto pedir y para cuántos días alcanza lo que queda.
 * Nunca cambia existencias: la única entrada de stock sigue siendo «Recibir mercancía».
 */
export function PurchaseSuggestionsPanel({ userId, businessId, enabled = true, onReceive, receivedCount = 0 }) {
  const { subscription, loading: planLoading } = useSubscription()
  const { isOwner } = useBusiness()
  const { hasPermission } = usePermissions()
  if (planLoading || !subscription) return null
  if (subscription.plan_id !== 'ultra') {
    return isOwner || hasPermission('config.view') ? <EliteInvite /> : null
  }
  return (
    <PurchaseList
      userId={userId}
      businessId={businessId}
      enabled={enabled}
      isOwner={isOwner}
      onReceive={onReceive}
      receivedCount={receivedCount}
    />
  )
}

function PurchaseList({ userId, businessId, enabled, isOwner, onReceive, receivedCount }) {
  const { formatCurrency } = useCurrency()
  const queryClient = useQueryClient()
  const businessKey = businessId || userId
  const queryKey = ['warehouse', 'purchase', businessKey]
  const [supplier, setSupplier] = useState(ALL_SUPPLIERS)
  // Cantidades escritas a mano ({ id: texto }). Viven aquí para no perderse al cambiar de página.
  const [edits, setEdits] = useState({})

  const query = useQuery({
    queryKey,
    queryFn: getPurchaseSuggestions,
    enabled: enabled && !!userId,
    staleTime: 0,
    refetchOnMount: 'always',
  })
  const coverDays = normalizeCoverDays(query.data?.coverDays)

  const coverMutation = useMutation({
    mutationFn: (days) => savePurchaseCoverDays(days, userId, businessId),
    onMutate: (days) => {
      const previous = queryClient.getQueryData(queryKey)
      queryClient.setQueryData(queryKey, (d) => (d ? { ...d, coverDays: days } : d))
      setEdits({})
      return { previous }
    },
    onError: (err, _days, ctx) => {
      queryClient.setQueryData(queryKey, ctx?.previous)
      notify.error(getSupabaseErrorMessage(err))
    },
    meta: { silentError: true },
  })

  // Lo recibido ya cambió las existencias: las cantidades escritas antes dejan de valer.
  useEffect(() => { setEdits({}) }, [receivedCount])

  const products = query.data?.products
  const { items, noDataCount } = useMemo(() => buildPurchaseList(products, coverDays), [products, coverDays])
  const suppliers = useMemo(() => supplierOptions(items), [items])
  const activeSupplier = suppliers.some((s) => s.value === supplier) ? supplier : ALL_SUPPLIERS
  const visible = useMemo(() => filterBySupplier(items, activeSupplier), [items, activeSupplier])
  const lines = linesToBuy(visible, edits)
  const invalid = visible.find((i) => Number.isNaN(parsePurchaseQty(qtyTextFor(i, edits), i.unit)))
  const { totals, withoutCost } = totalsByCurrency(lines)
  const firstDecideId = visible.find((i) => i.group === 'decide')?.id

  // Migración aún sin aplicar: Alertas queda como siempre.
  if (query.data === null) return null

  const setQty = (id, text) => setEdits((prev) => ({ ...prev, [id]: text }))
  const canAct = lines.length > 0 && !invalid
  const message = canAct ? buildPurchaseMessage(lines, { dateLabel: format(new Date(), 'dd/MM/yyyy') }) : ''
  const handleReceive = () => onReceive?.({
    productIds: lines.map((l) => l.item.id),
    partner: activeSupplier === ALL_SUPPLIERS ? '' : (visible[0]?.supplier || ''),
  })

  let body
  if (!query.data) {
    body = query.isError || query.fetchStatus === 'paused' ? (
      <p className="text-sm text-muted-foreground">
        {query.isError ? getSupabaseErrorMessage(query.error) : 'Necesitas conexión para calcular qué comprar.'}
      </p>
    ) : (
      <div className="space-y-2" role="status" aria-label="Calculando qué comprar">
        <Skeleton className="h-20 w-full rounded-lg" />
        <Skeleton className="h-20 w-full rounded-lg" />
      </div>
    )
  } else {
    const nothingKnown = items.length === 0 && noDataCount === products.length
    body = (
      <>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label id="cover-label">Comprar para cubrir</Label>
            {isOwner ? (
              <div role="radiogroup" aria-labelledby="cover-label" className="grid grid-cols-3 gap-2">
                {COVER_OPTIONS.map((days) => (
                  <Button
                    key={days}
                    type="button"
                    role="radio"
                    aria-checked={coverDays === days}
                    variant={coverDays === days ? 'default' : 'outline'}
                    className="px-2"
                    disabled={coverMutation.isPending}
                    onClick={() => { if (days !== coverDays) coverMutation.mutate(days) }}
                  >
                    {days} días
                  </Button>
                ))}
              </div>
            ) : (
              <p className="flex h-10 items-center text-sm coarse:h-11">{coverDays} días (lo elige el titular)</p>
            )}
          </div>
          {suppliers.length > 1 && (
            <div className="grid gap-2">
              <Label htmlFor="purchase-supplier">Proveedor</Label>
              <Select value={activeSupplier} onValueChange={setSupplier}>
                <SelectTrigger id="purchase-supplier"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_SUPPLIERS}>Todos ({items.length})</SelectItem>
                  {suppliers.map((s) => (
                    <SelectItem key={s.value} value={s.value}>{s.label} ({s.count})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>

        {items.length === 0 ? (
          <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
            {nothingKnown
              ? 'Todavía no hay suficientes salidas registradas para recomendar compras. Aparecerán cuando registres ventas varios días.'
              : `No hace falta comprar: lo que tienes alcanza para ${coverDays} días.`}
          </p>
        ) : (
          <>
            <ResponsiveListing
              queryKey={['purchase-rows', businessKey, coverDays, activeSupplier,
                visible.map((i) => `${i.id}:${i.stock}:${i.suggestedQty}`).join('|')]}
              queryFn={async ({ page, pageSize }) => ({
                data: visible.slice((page - 1) * pageSize, page * pageSize),
                count: visible.length,
              })}
              renderItem={(item) => (
                <>
                  {item.id === firstDecideId && (
                    <h4 className="mb-2 mt-3 text-sm font-semibold">Decide tú la cantidad</h4>
                  )}
                  <PurchaseRow
                    item={item}
                    qtyText={qtyTextFor(item, edits)}
                    onChange={setQty}
                    formatCurrency={formatCurrency}
                    showSupplier={activeSupplier === ALL_SUPPLIERS}
                  />
                </>
              )}
            />

            <div className="space-y-3 border-t pt-4">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <span className="text-sm font-medium">Costo estimado</span>
                <span className="flex flex-wrap gap-x-4 gap-y-1 text-base font-semibold tabular-nums" data-testid="purchase-totals">
                  {totals.length
                    ? totals.map((t) => <span key={t.currency}>{formatCurrency(t.amount, t.currency)}</span>)
                    : <span className="text-sm font-normal text-muted-foreground">Sin cantidades con costo</span>}
                </span>
              </div>
              {withoutCost > 0 && (
                <p className="text-xs text-muted-foreground">
                  No incluye {withoutCost} {withoutCost === 1 ? 'producto sin costo' : 'productos sin costo'}.
                </p>
              )}
              {invalid && (
                <p className="text-xs font-medium text-destructive">Corrige la cantidad de {invalid.name} para continuar.</p>
              )}
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button type="button" variant="outline" disabled={!canAct} onClick={handleReceive}>
                  <PackageCheck className="h-4 w-4" aria-hidden="true" /> Ya llegó: recibir mercancía
                </Button>
                {canAct ? (
                  <Button asChild>
                    <a href={buildWhatsappUrl(message)} target="_blank" rel="noopener noreferrer">
                      <MessageCircle className="h-4 w-4" aria-hidden="true" /> Enviar lista por WhatsApp
                    </a>
                  </Button>
                ) : (
                  <Button type="button" disabled>
                    <MessageCircle className="h-4 w-4" aria-hidden="true" /> Enviar lista por WhatsApp
                  </Button>
                )}
              </div>
            </div>
          </>
        )}

        {noDataCount > 0 && !nothingKnown && (
          <p className="text-xs text-muted-foreground">
            {noDataCount === 1
              ? '1 producto con existencias aún no tiene datos suficientes.'
              : `${noDataCount} productos con existencias aún no tienen datos suficientes.`}
          </p>
        )}
      </>
    )
  }

  return (
    <Card data-testid="purchase-panel">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <ShoppingCart className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" /> Qué comprar
        </CardTitle>
        <CardDescription>
          Lo que sale al día por los días que quieres cubrir, menos lo que te queda. Esta lista no cambia tus existencias.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">{body}</CardContent>
    </Card>
  )
}
