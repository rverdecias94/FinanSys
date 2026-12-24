/* eslint-disable react/prop-types */
import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Pencil, AlertTriangle, CheckCircle2, Search, Package, CloudOff, Printer, SlidersHorizontal } from 'lucide-react'
import { LabelPrintDialog } from './LabelPrintDialog'
import { ProductModal } from './ProductModal'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useSubscription } from '@/context/SubscriptionContext'
import { useCurrency } from '@/context/CurrencyContext'
import { usePermissions } from '@/context/PermissionContext'
import { ResponsiveListing } from '@/components/common/ResponsiveListing'
import { PendingSyncRow } from '@/components/common/PendingSyncRow'
import { listProducts, listProductsForSelection } from '@/services/almacen'
import { notify } from '@/services/notifications'
import { countQueuedMutations } from '@/offline/syncEngine'
import { PRODUCT_CREATE_KEY } from '@/offline/mutationDefaults'
import { isPackagedUnit, stockUnitPlural, stockUnitShort } from '@/utils/stockUnit'
import { saleQuotaStatus } from '@/utils/saleQuota'

export function ProductList({
  userId,
  businessId,
  enabled = true,
  onRefresh,
  onProductCreated,
  categories = [],
  online = true,
  createRequested = false,
  onCreateHandled,
}) {
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [editingProduct, setEditingProduct] = useState(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('all')
  const [labelProducts, setLabelProducts] = useState(null) // null = cerrado; array = productos a etiquetar
  const [labelsLoading, setLabelsLoading] = useState(false)
  const { checkLimit, recordUsage, getRemainingUsage } = useSubscription()
  const { formatCurrency, businessCurrencies } = useCurrency()
  const { hasPermission } = usePermissions()
  const queryClient = useQueryClient()

  const handleEdit = (product) => {
    if (product?._pending || String(product?.id).startsWith('pending-')) {
      notify.info('Este producto aún no se ha sincronizado. Espera a que se suba para editarlo.')
      return
    }
    setEditingProduct(product)
    setModalOpen(true)
  }

  const openAllLabels = async () => {
    setLabelsLoading(true)
    try {
      const all = await listProductsForSelection({ userId, businessId })
      const q = search.trim().toLowerCase()
      setLabelProducts(all.filter((p) => (
        (category === 'all' || p.category === category)
        && (!q || [p.name, p.sku, p.barcode].some((v) => String(v ?? '').toLowerCase().includes(q)))
      )))
    } catch (err) {
      notify.error(err?.message || 'No se pudieron cargar los productos')
    } finally {
      setLabelsLoading(false)
    }
  }

  const handleCreate = () => {
    // C3/C5b: cupo local + creates ya en cola offline.
    const queuedCreates = countQueuedMutations(queryClient, PRODUCT_CREATE_KEY)
    const remaining = getRemainingUsage('products')
    if (remaining !== Infinity && remaining - queuedCreates <= 0) {
      checkLimit('products', Number.MAX_SAFE_INTEGER)
      return
    }
    if (!checkLimit('products')) return
    setEditingProduct(null)
    setModalOpen(true)
  }

  const effectiveKey = businessId || userId
  const queryKey = useMemo(
    () => ['warehouse', 'products', effectiveKey, { search, category }],
    [effectiveKey, search, category]
  )

  const renderProduct = (p) => {
    const isLowStock = p.stock <= (p.min_stock || 5)
    const pending = Boolean(p._pending) || String(p.id).startsWith('pending-')
    const quota = saleQuotaStatus(p)
    return (
      <div id={`producto-${p.id}`} className="scroll-mt-20">
      <PendingSyncRow pending={pending}>
        <div className="flex min-w-0 items-start gap-3 sm:items-center">
          <div className="shrink-0 rounded-full bg-primary/10 p-2">
            <Package className="h-4 w-4 text-primary" />
          </div>
          <div className="min-w-0">
            <div className="font-medium break-words">{p.name}</div>
            <div className="text-sm text-muted-foreground">
              {p.category}{p.sku ? ` · ${p.sku}` : ''}{p.barcode ? ` · ${p.barcode}` : ''}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t pt-3 sm:shrink-0 sm:justify-end sm:gap-4 sm:border-0 sm:pt-0">
          <div className="flex min-w-0 flex-col items-start gap-1.5 sm:items-end">
            <div className="whitespace-nowrap font-semibold tabular-nums">
              {p.is_for_sale === false
                ? <span className="text-sm font-medium text-muted-foreground">Sin precio de venta</span>
                : formatCurrency(p.unit_price, p.currency)}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
              <Badge variant="outline">
                Stock: {p.stock}{' '}
                {Number(p.stock) === 1 ? stockUnitShort(p.stock_unit) : stockUnitPlural(p.stock_unit)}
              </Badge>
              {isPackagedUnit(p.stock_unit) && (
                <Badge variant="outline">Por {stockUnitShort(p.stock_unit)}</Badge>
              )}
              {p.is_for_sale === false && (
                <Badge variant="secondary">Uso interno</Badge>
              )}
              {(quota.kind === 'ok' || quota.kind === 'limited_by_stock') && (
                <Badge variant="outline" className="border-primary/40 text-primary" title="Unidades que ven Mostrador y tienda web">
                  Para clientes: {quota.offered}
                </Badge>
              )}
              {quota.kind === 'exhausted' && (
                <Badge variant="outline" className="gap-1 border-destructive/40 text-destructive" title="Mostrador y tienda web no pueden vender este producto hasta que subas el cupo">
                  <AlertTriangle className="h-3 w-3" aria-hidden="true" /> Sin cupo para clientes
                </Badge>
              )}
              {isLowStock ? (
                <Badge variant="destructive" className="gap-1">
                  <AlertTriangle className="h-3 w-3" /> Bajo
                </Badge>
              ) : (
                !pending && (
                  <Badge variant="secondary" className="gap-1">
                    <CheckCircle2 className="h-3 w-3" /> OK
                  </Badge>
                )
              )}
              {pending && (
                <Badge variant="outline" className="gap-1 border-warning/40 text-warning">
                  <CloudOff className="h-3 w-3" aria-hidden="true" />
                  Sync
                </Badge>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {!pending && String(p.barcode ?? '').trim() && (
              <Button
                variant="ghost"
                size="sm"
                aria-label="Imprimir etiqueta"
                title="Imprimir etiqueta"
                onClick={() => setLabelProducts([p])}
              >
                <Printer className="h-4 w-4" />
              </Button>
            )}
            {hasPermission('warehouse.edit') && (
              <Button variant="ghost" size="sm" aria-label="Editar producto" title="Editar producto" disabled={pending} onClick={() => handleEdit(p)}>
                <Pencil className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
      </PendingSyncRow>
      </div>
    )
  }

  // «Nuevo producto» vive en la cabecera de Almacén: aquí solo se abre el modal cuando lo piden.
  useEffect(() => {
    if (!createRequested) return
    if (hasPermission('warehouse.create')) handleCreate()
    onCreateHandled?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createRequested])

  const activeFilters = (category !== 'all' ? 1 : 0)

  return (
    <div id="almacen-productos" className="scroll-mt-20 space-y-4">
      {/* Filtros: en móvil solo el buscador; categoría y etiquetas se pliegan */}
      <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex w-full gap-2 sm:w-auto">
          <div className="relative min-w-0 flex-1 sm:w-60 sm:flex-none">
            <Search className="absolute left-2 top-3.5 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Input
              placeholder="Buscar producto..."
              aria-label="Buscar producto"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-11 pl-8"
            />
          </div>
          <Button
            variant="outline"
            className="shrink-0 gap-1.5 sm:hidden"
            aria-expanded={filtersOpen}
            aria-controls="almacen-filtros"
            onClick={() => setFiltersOpen((v) => !v)}
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            Filtros{activeFilters > 0 ? ` (${activeFilters})` : ''}
          </Button>
        </div>
        <div
          id="almacen-filtros"
          className={`${filtersOpen ? 'grid' : 'hidden'} w-full grid-cols-1 gap-2 sm:flex sm:w-auto sm:flex-row sm:items-center`}
        >
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger className="w-full sm:w-[180px]" aria-label="Categoría">
              <SelectValue placeholder="Categoría" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas las categorías</SelectItem>
              {categories.map((c) => (
                <SelectItem key={c.name} value={c.name}>{c.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            className="w-full justify-center gap-2 sm:w-auto"
            disabled={labelsLoading || !online}
            onClick={openAllLabels}
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            Etiquetas
          </Button>
        </div>
      </div>

      <ResponsiveListing
        queryKey={queryKey}
        queryFn={({ page, pageSize }) => listProducts({ page, pageSize, search, category, userId, businessId })}
        enabled={enabled && !!userId}
        getItemKey={(p) => p.id}
        renderItem={renderProduct}
        emptyIcon={Package}
        emptyMessage={online
          ? 'No hay productos registrados'
          : 'Sin copia local de productos. Entra con conexión una vez para guardarla aquí.'}
        loadingMessage="Cargando productos..."
      />

      <LabelPrintDialog
        open={labelProducts !== null}
        products={labelProducts || []}
        title={labelProducts?.length === 1 ? 'Imprimir etiqueta' : 'Imprimir etiquetas'}
        onClose={() => setLabelProducts(null)}
      />

      <ProductModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        product={editingProduct}
        onSuccess={(meta) => {
          // Solo cuenta uso tras create real (también al sincronizar offline).
          if (meta?.created) {
            recordUsage('products')
            onProductCreated && onProductCreated(meta.product)
          }
          setModalOpen(false)
          setEditingProduct(null)
          queryClient.invalidateQueries({ queryKey: ['warehouse'] })
          onRefresh && onRefresh()
        }}
        categories={categories}
        currencies={businessCurrencies}
      />
    </div>
  )
}
