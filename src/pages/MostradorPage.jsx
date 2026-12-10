import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Crown, Loader2, Minus, Plus, Receipt, ScanBarcode, Search, ShoppingCart, Trash2, UserRound, Wallet, X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useBusiness } from '@/context/BusinessContext'
import { useSubscription } from '@/context/SubscriptionContext'
import { supabase } from '@/config/supabase'
import { listContacts } from '@/services/contacts'
import { notify } from '@/services/notifications'
import { getStoreSettings, listStoreAccounts } from '@/services/store'
import {
  buildLines, defaultAccountId, findProductByCode, maxQty, setLineQty, totalsByCurrency,
} from '@/utils/posTicket'
import { formatCatalogPrice } from '@/utils/publicCatalog'
import { stockUnitShort } from '@/utils/stockUnit'

// Por debajo de este stock se avisa «Quedan N» (igual que la tienda pública).
const LOW_STOCK_THRESHOLD = 5

function EliteUpsell() {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center px-4 py-16 text-center">
      <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-2xl bg-primary/10">
        <Crown className="h-10 w-10 text-primary" aria-hidden="true" />
      </div>
      <h2 className="text-2xl font-bold tracking-tight">Mostrador — plan Élite</h2>
      <p className="mt-3 max-w-md text-muted-foreground">
        Cobra tus ventas en persona desde un punto de venta ágil, con tus productos a un toque.
        Disponible en el plan <strong>Élite</strong>.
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

function ProductTile({ product, inTicket, onAdd }) {
  const { soldOut, low } = stockStatus(product)
  return (
    <button
      type="button"
      onClick={() => onAdd(product)}
      disabled={soldOut}
      className={`relative flex min-w-0 flex-col gap-1.5 rounded-xl border bg-card p-3 text-left shadow-sm transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60 ${inTicket ? 'border-primary ring-1 ring-primary/40' : ''}`}
      aria-label={inTicket ? `${product.name}, ${inTicket} en el ticket` : product.name}
    >
      <div className="flex min-h-5 items-center justify-between gap-2">
        <p className="min-w-0 truncate text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {product.category}
        </p>
        {soldOut ? (
          <span className="shrink-0 rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive">
            Agotado
          </span>
        ) : low != null && (
          <span className="shrink-0 rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-semibold text-warning">
            {low === 1 ? 'Última unidad' : `Quedan ${low}`}
          </span>
        )}
      </div>
      <h3 className="line-clamp-2 min-h-[2.5rem] text-[15px] font-semibold leading-snug">{product.name}</h3>
      <p className="mt-auto text-[15px] font-bold tabular-nums text-primary">
        {formatCatalogPrice(product.unit_price, product.currency)}
        <span className="ml-1 text-xs font-normal text-muted-foreground">/ {stockUnitShort(product.stock_unit)}</span>
      </p>
      {inTicket > 0 && (
        <span className="absolute -right-1.5 -top-2 rounded-full bg-primary px-2 py-0.5 text-[11px] font-bold tabular-nums text-primary-foreground shadow-sm">
          ×{inTicket}
        </span>
      )}
    </button>
  )
}

/* ── Stepper de cantidad (molde de Tienda.jsx, con tokens del tema) ───── */

function Stepper({ quantity, max, onChange, ariaName }) {
  const btn = 'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border bg-background transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40'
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

/* ── Cliente opcional (búsqueda en Contactos) ─────────────────────────── */

function CustomerPicker({ businessId, customer, onChange }) {
  const [term, setTerm] = useState('')
  const [debounced, setDebounced] = useState('')

  useEffect(() => {
    const t = setTimeout(() => setDebounced(term.trim()), 250)
    return () => clearTimeout(t)
  }, [term])

  const contactsQuery = useQuery({
    queryKey: ['pos-contacts', businessId, debounced],
    queryFn: () => listContacts({
      userId: businessId, businessId, search: debounced, kind: 'cliente', pageSize: 6,
    }),
    enabled: Boolean(businessId && debounced),
    staleTime: 30_000,
  })
  const results = contactsQuery.data?.data || []

  if (customer) {
    return (
      <div className="flex min-h-10 items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-1.5">
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <UserRound className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate">{customer.name}</span>
        </span>
        <button
          type="button"
          onClick={() => onChange(null)}
          aria-label="Quitar cliente"
          className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-muted"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-1.5">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          id="pos-customer"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder="Buscar cliente…"
          className="h-10 pl-9"
          autoComplete="off"
        />
      </div>
      {debounced && (
        <div className="overflow-hidden rounded-lg border bg-card">
          {contactsQuery.isLoading ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">Buscando…</p>
          ) : results.length === 0 ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">Sin resultados. Puedes dejarlo vacío.</p>
          ) : (
            <ul className="max-h-44 divide-y overflow-y-auto">
              {results.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => { onChange({ id: c.id, name: c.name }); setTerm(''); setDebounced('') }}
                    className="flex w-full min-w-0 items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/60"
                  >
                    <UserRound className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="truncate">{c.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

/* ── Ticket ───────────────────────────────────────────────────────────── */

function TicketPanel({
  lines, totals, onQty, onClear, businessId,
  customer, onCustomer, note, onNote,
  accounts, accountByCurrency, onAccount, panelRef,
}) {
  const count = lines.reduce((n, l) => n + l.quantity, 0)
  return (
    <Card ref={panelRef} className="flex flex-col scroll-mt-4 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-6rem)]">
      <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Receipt className="h-4 w-4" aria-hidden="true" />
          Ticket
          {count > 0 && (
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-bold tabular-nums text-primary">{count}</span>
          )}
        </CardTitle>
        {lines.length > 0 && (
          <Button type="button" variant="ghost" size="sm" className="h-8 gap-1.5 text-muted-foreground hover:text-destructive" onClick={onClear}>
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
                    <Stepper
                      quantity={line.quantity}
                      max={maxQty(line.product)}
                      ariaName={line.name}
                      onChange={(q) => onQty(line.product, q)}
                    />
                    <span className="text-sm font-bold tabular-nums">{formatCatalogPrice(line.amount, line.currency)}</span>
                  </div>
                </li>
              ))}
            </ul>

            <div className="space-y-1.5 rounded-xl bg-muted/40 px-3 py-2.5">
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
          <div className="space-y-1.5">
            <Label htmlFor="pos-customer" className="text-xs font-medium text-muted-foreground">Cliente (opcional)</Label>
            <CustomerPicker businessId={businessId} customer={customer} onChange={onCustomer} />
          </div>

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

          {totals.length > 0 && (
            <div className="space-y-2">
              <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                Caja de cobro
              </p>
              {totals.map(({ currency }) => (
                <div key={currency} className="grid grid-cols-[3.25rem_minmax(0,1fr)] items-center gap-2">
                  <Label htmlFor={`pos-account-${currency}`} className="font-normal">{currency}</Label>
                  <select
                    id={`pos-account-${currency}`}
                    className="h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    value={String(accountByCurrency[currency] ?? '')}
                    onChange={(e) => onAccount(currency, e.target.value)}
                  >
                    <option value="">Automática (Efectivo {currency})</option>
                    {accounts.filter((a) => a.currency_code === currency).map((a) => (
                      <option key={a.id} value={a.id}>{a.name}</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          )}

          <Button type="button" className="h-11 w-full" disabled title="Disponible próximamente">
            Cobrar
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

export default function MostradorPage() {
  const { businessId, isOwner } = useBusiness()
  const { subscription } = useSubscription()
  const [search, setSearch] = useState('')
  const [scan, setScan] = useState('')
  const [cart, setCart] = useState({}) // { [productId]: cantidad }
  const [customer, setCustomer] = useState(null) // { id, name } | null
  const [note, setNote] = useState('')
  const [accountOverride, setAccountOverride] = useState({}) // { [moneda]: id | '' }
  const scanRef = useRef(null)
  const ticketRef = useRef(null)

  const isElite = subscription?.plan_id === 'ultra'

  const productsQuery = useQuery({
    queryKey: ['pos-products', businessId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('products')
        .select('id, name, category, unit_price, currency, stock, stock_unit, sku, barcode')
        .eq('user_id', businessId)
        .eq('is_for_sale', true)
        .order('name')
        .limit(500)
      if (error) throw error
      return data || []
    },
    enabled: Boolean(businessId && isOwner && isElite),
  })

  // Cajas de ingreso: mismas fuentes que «Mi Tienda → Caja de ingresos».
  const accountsQuery = useQuery({
    queryKey: ['store-accounts', businessId],
    queryFn: () => listStoreAccounts(businessId),
    enabled: Boolean(businessId && isOwner && isElite),
  })
  const settingsQuery = useQuery({
    queryKey: ['pos-store-settings', businessId],
    queryFn: () => getStoreSettings(businessId),
    enabled: Boolean(businessId && isOwner && isElite),
  })
  const accounts = useMemo(() => accountsQuery.data || [], [accountsQuery.data])
  const incomeAccounts = settingsQuery.data?.store_income_accounts

  const products = useMemo(() => productsQuery.data || [], [productsQuery.data])
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    if (!term) return products
    return products.filter((p) => (
      (p.name || '').toLowerCase().includes(term) || (p.category || '').toLowerCase().includes(term)
    ))
  }, [products, search])

  const lines = useMemo(() => buildLines(cart, products), [cart, products])
  const totals = useMemo(() => totalsByCurrency(lines), [lines])
  const qtyById = useMemo(() => Object.fromEntries(lines.map((l) => [l.productId, l.quantity])), [lines])

  // Caja efectiva por moneda: elección manual → configurada en la tienda → Efectivo {moneda} → '' (automática).
  const accountByCurrency = useMemo(() => {
    const out = {}
    for (const { currency } of totals) {
      out[currency] = accountOverride[currency] ?? defaultAccountId(currency, accounts, incomeAccounts) ?? ''
    }
    return out
  }, [totals, accountOverride, accounts, incomeAccounts])

  const setQty = (product, qty) => setCart((prev) => setLineQty(prev, product, qty))

  const addProduct = (product) => {
    const max = maxQty(product)
    if (max <= 0) { notify.error(`${product.name} está agotado`); return false }
    if ((qtyById[product.id] || 0) >= max) {
      notify.info(`Ya añadiste todo el stock de ${product.name}`)
      return false
    }
    setCart((prev) => setLineQty(prev, product, (prev[product.id] || 0) + 1))
    return true
  }

  const submitScan = () => {
    const code = scan.trim()
    if (!code) return
    const product = findProductByCode(products, code)
    if (!product) {
      notify.error('No se encontró un producto único con ese código', { description: code })
    } else if (addProduct(product)) {
      notify.success(`${product.name} añadido`)
    }
    setScan('')
    scanRef.current?.focus()
  }

  const clearTicket = () => {
    setCart({})
    setCustomer(null)
    setNote('')
    setAccountOverride({})
  }

  if (!isOwner) {
    return (
      <div className="flex h-64 items-center justify-center px-4 text-center">
        <p className="text-muted-foreground">Solo el propietario puede usar el mostrador.</p>
      </div>
    )
  }

  if (!isElite) return <EliteUpsell />

  return (
    <div className="space-y-4 animate-in fade-in duration-500">
      <div className="flex items-center justify-between gap-3">
        <h1 className="flex min-w-0 items-center gap-3 text-2xl font-bold tracking-tight sm:text-3xl">
          <div className="rounded-lg bg-primary/10 p-2">
            <ShoppingCart className="h-8 w-8 text-primary" aria-hidden="true" />
          </div>
          Mostrador
        </h1>
        {lines.length > 0 && (
          <Button
            type="button"
            size="sm"
            className="shrink-0 gap-1.5 lg:hidden"
            onClick={() => ticketRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          >
            <Receipt className="h-4 w-4" aria-hidden="true" />
            Ver ticket · {lines.reduce((n, l) => n + l.quantity, 0)}
          </Button>
        )}
      </div>

      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start xl:grid-cols-[minmax(0,1fr)_26rem]">
        {/* Catálogo */}
        <section className="min-w-0 space-y-4" aria-label="Productos a la venta">
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="relative min-w-0">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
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
            <div className="relative min-w-0">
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
          </div>

          {productsQuery.isLoading ? (
            <div className="flex h-40 items-center justify-center">
              <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
            </div>
          ) : productsQuery.isError ? (
            <div className="space-y-2 rounded-xl border border-dashed py-10 text-center">
              <p className="text-sm text-destructive">No se pudieron cargar los productos.</p>
              <Button variant="outline" size="sm" onClick={() => productsQuery.refetch()}>Reintentar</Button>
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
                <ProductTile key={product.id} product={product} inTicket={qtyById[product.id] || 0} onAdd={addProduct} />
              ))}
            </div>
          )}
        </section>

        {/* Ticket */}
        <TicketPanel
          panelRef={ticketRef}
          lines={lines}
          totals={totals}
          onQty={setQty}
          onClear={clearTicket}
          businessId={businessId}
          customer={customer}
          onCustomer={setCustomer}
          note={note}
          onNote={setNote}
          accounts={accounts}
          accountByCurrency={accountByCurrency}
          onAccount={(currency, id) => setAccountOverride((prev) => ({ ...prev, [currency]: id }))}
        />
      </div>
    </div>
  )
}
