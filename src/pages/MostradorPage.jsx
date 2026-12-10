import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Crown, Loader2, Receipt, Search, ShoppingCart, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { useBusiness } from '@/context/BusinessContext'
import { useSubscription } from '@/context/SubscriptionContext'
import { supabase } from '@/config/supabase'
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

function ProductTile({ product }) {
  const { soldOut, low } = stockStatus(product)
  return (
    <button
      type="button"
      // TODO(Fase 2): añadir el producto al ticket.
      onClick={() => {}}
      disabled={soldOut}
      className="flex min-w-0 flex-col gap-1.5 rounded-xl border bg-card p-3 text-left shadow-sm transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
      aria-label={product.name}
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
    </button>
  )
}

function TicketPanel() {
  return (
    <Card className="flex flex-col lg:sticky lg:top-4 lg:max-h-[calc(100dvh-6rem)]">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Receipt className="h-4 w-4" aria-hidden="true" />
          Ticket
        </CardTitle>
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 flex-col">
        <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed px-4 py-10 text-center lg:min-h-[16rem]">
          <ShoppingCart className="mb-3 h-8 w-8 text-muted-foreground/40" aria-hidden="true" />
          <p className="font-medium text-muted-foreground">Aún no hay productos</p>
          <p className="mt-1 text-sm text-muted-foreground">Toca un producto para añadirlo a la venta.</p>
        </div>
      </CardContent>
    </Card>
  )
}

export default function MostradorPage() {
  const { businessId, isOwner } = useBusiness()
  const { subscription } = useSubscription()
  const [search, setSearch] = useState('')

  const isElite = subscription?.plan_id === 'ultra'

  const productsQuery = useQuery({
    queryKey: ['pos-products', businessId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('products')
        .select('id, name, category, unit_price, currency, stock, stock_unit')
        .eq('user_id', businessId)
        .eq('is_for_sale', true)
        .order('name')
        .limit(500)
      if (error) throw error
      return data || []
    },
    enabled: Boolean(businessId && isOwner && isElite),
  })

  const products = useMemo(() => productsQuery.data || [], [productsQuery.data])
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    if (!term) return products
    return products.filter((p) => (
      (p.name || '').toLowerCase().includes(term) || (p.category || '').toLowerCase().includes(term)
    ))
  }, [products, search])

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
      <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight sm:text-3xl">
        <div className="rounded-lg bg-primary/10 p-2">
          <ShoppingCart className="h-8 w-8 text-primary" aria-hidden="true" />
        </div>
        Mostrador
      </h1>

      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start xl:grid-cols-[minmax(0,1fr)_26rem]">
        {/* Catálogo */}
        <section className="min-w-0 space-y-4" aria-label="Productos a la venta">
          <div className="relative">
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
              {filtered.map((product) => <ProductTile key={product.id} product={product} />)}
            </div>
          )}
        </section>

        {/* Ticket */}
        <TicketPanel />
      </div>
    </div>
  )
}
