import { useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import { CheckCircle2, Minus, Plus, Search, ShoppingBag } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { getPublicCatalog, submitPublicCatalogOrder } from '@/services/publicCatalog'
import { formatCatalogPrice, summarizeCatalogCart } from '@/utils/publicCatalog'
import { stockUnitPlural, stockUnitShort } from '@/utils/stockUnit'
import { getSupabaseErrorMessage } from '@/services/notifications'

function CatalogLoading() {
  return (
    <main className="mx-auto min-h-screen max-w-5xl px-4 py-10 sm:px-6" aria-busy="true">
      <div className="h-8 w-2/3 animate-pulse rounded bg-muted" />
      <div className="mt-4 h-11 animate-pulse rounded bg-muted" />
      <div className="mt-8 space-y-4">
        {[1, 2, 3].map((item) => <div key={item} className="h-20 animate-pulse rounded bg-muted" />)}
      </div>
    </main>
  )
}

export default function PublicCatalog() {
  const { slug = '' } = useParams()
  const catalogQuery = useQuery({
    queryKey: ['public-catalog', slug],
    queryFn: () => getPublicCatalog(slug),
    enabled: Boolean(slug),
    staleTime: 30_000,
  })
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('all')
  const [cart, setCart] = useState({})
  const [cartOpen, setCartOpen] = useState(false)
  const [customerName, setCustomerName] = useState('')
  const [customerContact, setCustomerContact] = useState('')
  const [notes, setNotes] = useState('')
  const [orderResult, setOrderResult] = useState(null)

  const catalogProducts = catalogQuery.data?.products
  const products = useMemo(() => catalogProducts || [], [catalogProducts])
  const categories = useMemo(
    () => [...new Set(products.map((product) => product.category).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'es')),
    [products],
  )
  const filteredProducts = useMemo(() => {
    const term = search.trim().toLocaleLowerCase('es')
    return products.filter((product) => {
      const matchesCategory = category === 'all' || product.category === category
      const matchesSearch = !term
        || `${product.name} ${product.category}`.toLocaleLowerCase('es').includes(term)
      return matchesCategory && matchesSearch
    })
  }, [category, products, search])
  const cartSummary = useMemo(() => summarizeCatalogCart(products, cart), [cart, products])

  const orderMutation = useMutation({
    mutationFn: () => submitPublicCatalogOrder({
      slug,
      customerName,
      customerContact,
      notes,
      items: cartSummary.lines.map((line) => ({ productId: line.id, quantity: line.quantity })),
    }),
    onSuccess: (result) => {
      setOrderResult(result)
      setCart({})
      setCustomerName('')
      setCustomerContact('')
      setNotes('')
    },
  })

  const updateQuantity = (product, quantity) => {
    const next = Math.min(Number(product.stock), Number(quantity))
    setCart((current) => {
      if (!Number.isFinite(next) || next <= 0) {
        const remaining = { ...current }
        delete remaining[product.id]
        return remaining
      }
      return { ...current, [product.id]: next }
    })
  }

  if (catalogQuery.isLoading) return <CatalogLoading />

  if (catalogQuery.isError || !catalogQuery.data) {
    const failedToLoad = catalogQuery.isError
    return (
      <main className="mx-auto flex min-h-screen max-w-2xl flex-col items-center justify-center px-4 py-12 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">
          {failedToLoad ? 'No se pudo cargar el catálogo' : 'Catálogo no disponible'}
        </h1>
        <p className="mt-2 text-muted-foreground">
          {failedToLoad
            ? 'Comprueba tu conexión e inténtalo de nuevo.'
            : 'Este enlace no existe o el negocio dejó de publicarlo.'}
        </p>
        {failedToLoad && (
          <Button className="mt-5" variant="outline" onClick={() => catalogQuery.refetch()}>
            Reintentar
          </Button>
        )}
      </main>
    )
  }

  const businessName = catalogQuery.data.business_name || 'Catálogo'
  const submitError = orderMutation.error ? getSupabaseErrorMessage(orderMutation.error) : ''

  return (
    <main className="min-h-screen bg-background pb-28">
      <div className="mx-auto max-w-5xl px-4 pb-8 pt-7 sm:px-6 sm:pt-10">
        <header className="border-b pb-5">
          <h1 className="break-words text-2xl font-semibold tracking-tight sm:text-3xl">{businessName}</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Existencias orientativas. El negocio confirmará disponibilidad y precio antes de completar la venta.
          </p>
        </header>

        <section className="pt-5" aria-label="Buscar y filtrar productos">
          <div className="relative max-w-xl">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar productos"
              aria-label="Buscar productos"
              className="pl-9"
            />
          </div>
          {categories.length > 0 && (
            <div className="mt-4 flex gap-2 overflow-x-auto pb-2" aria-label="Categorías">
              <Button
                type="button"
                size="sm"
                variant={category === 'all' ? 'default' : 'secondary'}
                className="shrink-0 rounded-full"
                onClick={() => setCategory('all')}
              >
                Todos
              </Button>
              {categories.map((item) => (
                <Button
                  type="button"
                  size="sm"
                  key={item}
                  variant={category === item ? 'default' : 'secondary'}
                  className="shrink-0 rounded-full"
                  onClick={() => setCategory(item)}
                >
                  {item}
                </Button>
              ))}
            </div>
          )}
        </section>

        <section className="mt-5" aria-labelledby="catalog-products-heading">
          <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="catalog-products-heading" className="text-lg font-semibold">Productos</h2>
            <span className="text-sm text-muted-foreground">
              {filteredProducts.length} {filteredProducts.length === 1 ? 'producto' : 'productos'}
            </span>
          </div>

          {filteredProducts.length ? (
            <div className="divide-y">
              {filteredProducts.map((product) => {
                const quantity = Number(cart[product.id]) || 0
                const stock = Number(product.stock) || 0
                const unitLabel = stock === 1
                  ? stockUnitShort(product.stock_unit)
                  : stockUnitPlural(product.stock_unit)
                return (
                  <article key={product.id} className="flex min-w-0 flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                    <div className="min-w-0">
                      <h3 className="break-words font-medium">{product.name}</h3>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {product.category ? `${product.category} · ` : ''}
                        {stock.toLocaleString('es-CU')} {unitLabel} disponibles
                      </p>
                    </div>
                    <div className="flex min-w-0 items-center justify-between gap-3 sm:shrink-0 sm:justify-end">
                      <div className="text-right">
                        <p className="whitespace-nowrap font-semibold tabular-nums">
                          {formatCatalogPrice(product.unit_price, product.currency)}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          por {stockUnitShort(product.stock_unit)}
                        </p>
                      </div>
                      {quantity > 0 ? (
                        <div className="flex items-center gap-1" aria-label={`Cantidad solicitada de ${product.name}`}>
                          <Button
                            type="button"
                            size="icon"
                            variant="outline"
                            aria-label={`Quitar una ${stockUnitShort(product.stock_unit)} de ${product.name}`}
                            onClick={() => updateQuantity(product, quantity - 1)}
                          >
                            <Minus className="h-4 w-4" aria-hidden="true" />
                          </Button>
                          <span className="w-8 text-center tabular-nums" aria-live="polite">{quantity}</span>
                          <Button
                            type="button"
                            size="icon"
                            variant="outline"
                            aria-label={`Añadir una ${stockUnitShort(product.stock_unit)} de ${product.name}`}
                            disabled={quantity >= stock}
                            onClick={() => updateQuantity(product, quantity + 1)}
                          >
                            <Plus className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        </div>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          disabled={stock <= 0}
                          onClick={() => updateQuantity(product, Math.min(1, stock))}
                        >
                          Añadir
                        </Button>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          ) : (
            <div className="border-y py-10 text-center">
              <p className="font-medium">
                {products.length ? 'No encontramos productos con esa búsqueda.' : 'Todavía no hay productos publicados.'}
              </p>
              {search && (
                <Button className="mt-3" variant="link" onClick={() => setSearch('')}>
                  Limpiar búsqueda
                </Button>
              )}
            </div>
          )}
        </section>
      </div>

      {cartSummary.productCount > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-background px-4 py-3 shadow-[0_-8px_24px_rgba(0,0,0,0.06)] sm:px-6">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-medium">
                {cartSummary.productCount} {cartSummary.productCount === 1 ? 'producto' : 'productos'}
              </p>
              <p className="truncate text-sm text-muted-foreground">
                {cartSummary.totals.map(({ currency, amount }) => formatCatalogPrice(amount, currency)).join(' · ')}
              </p>
            </div>
            <Button className="shrink-0" onClick={() => { setOrderResult(null); setCartOpen(true) }}>
              <ShoppingBag className="mr-2 h-4 w-4" aria-hidden="true" />
              Revisar solicitud
            </Button>
          </div>
        </div>
      )}

      <Dialog
        open={cartOpen}
        onOpenChange={(open) => {
          setCartOpen(open)
          if (open) setOrderResult(null)
        }}
      >
        <DialogContent className="max-h-[90dvh] w-[calc(100%-1rem)] max-w-lg overflow-y-auto p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle>{orderResult ? 'Solicitud enviada' : 'Revisa tu solicitud'}</DialogTitle>
            <DialogDescription>
              {orderResult
                ? 'El negocio debe confirmar disponibilidad. No se realizó ningún cobro ni reserva.'
                : 'El negocio revisará productos, existencias y precio antes de confirmar.'}
            </DialogDescription>
          </DialogHeader>

          {orderResult ? (
            <div className="space-y-4 py-2">
              <div className="flex items-start gap-3 rounded-md bg-success/10 p-4 text-success">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                <p className="font-medium">Tu solicitud llegó al negocio.</p>
              </div>
              <Button className="w-full" onClick={() => setCartOpen(false)}>Cerrar</Button>
            </div>
          ) : (
            <form
              className="space-y-5"
              onSubmit={(event) => {
                event.preventDefault()
                orderMutation.mutate()
              }}
            >
              <ul className="divide-y rounded-md border">
                {cartSummary.lines.map((line) => (
                  <li key={line.id} className="flex min-w-0 items-start justify-between gap-3 p-3">
                    <div className="min-w-0">
                      <p className="break-words font-medium">{line.product_name || line.name}</p>
                      <p className="text-sm text-muted-foreground">
                        {line.quantity} {Number(line.quantity) === 1
                          ? stockUnitShort(line.stock_unit)
                          : stockUnitPlural(line.stock_unit)} × {formatCatalogPrice(line.unit_price, line.currency)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label={`Quitar una unidad de ${line.name}`}
                        onClick={() => updateQuantity(line, line.quantity - 1)}
                      >
                        <Minus className="h-4 w-4" aria-hidden="true" />
                      </Button>
                      <span className="w-6 text-center tabular-nums">{line.quantity}</span>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label={`Añadir una unidad de ${line.name}`}
                        disabled={line.quantity >= Number(line.stock)}
                        onClick={() => updateQuantity(line, line.quantity + 1)}
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="space-y-1.5">
                {cartSummary.totals.map(({ currency, amount }) => (
                  <div key={currency} className="flex justify-between gap-3 font-semibold tabular-nums">
                    <span>Subtotal {currency}</span>
                    <span>{formatCatalogPrice(amount, currency)}</span>
                  </div>
                ))}
              </div>

              <div className="space-y-2">
                <Label htmlFor="catalog-customer-name">Tu nombre</Label>
                <Input
                  id="catalog-customer-name"
                  autoComplete="name"
                  maxLength={120}
                  required
                  value={customerName}
                  onChange={(event) => setCustomerName(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="catalog-customer-contact">Teléfono o correo</Label>
                <Input
                  id="catalog-customer-contact"
                  autoComplete="email"
                  maxLength={200}
                  required
                  value={customerContact}
                  onChange={(event) => setCustomerContact(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="catalog-order-notes">Nota <span className="font-normal text-muted-foreground">(opcional)</span></Label>
                <Textarea
                  id="catalog-order-notes"
                  maxLength={1000}
                  rows={3}
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                />
              </div>

              {submitError && <p className="text-sm text-destructive" role="alert">{submitError}</p>}
              <p className="text-xs text-muted-foreground">
                Enviar no significa comprar. El negocio confirmará la solicitud y el pago se hará aparte.
              </p>
              <Button
                type="submit"
                className="w-full"
                loading={orderMutation.isPending}
                disabled={!cartSummary.productCount || orderMutation.isPending}
              >
                Enviar solicitud
              </Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </main>
  )
}
