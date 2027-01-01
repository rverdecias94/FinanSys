/* eslint-disable react/prop-types */
import { useState, useEffect, useRef } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { deleteProduct, generateProductSku, nextInternalBarcode } from '@/services/almacen'
import { barcodeWarning } from '@/utils/barcode'
import { parseSaleQuota } from '@/utils/saleQuota'
import { BarcodeScannerDialog } from '@/components/barcode/BarcodeScannerDialog'
import { Camera, ChevronDown } from 'lucide-react'
import { useSession } from '@/hooks/useSession'
import { useBusiness } from '@/context/BusinessContext'
import { onlineManager, useMutation, useQueryClient } from '@tanstack/react-query'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'
import { notifyOfflineQueued } from '@/services/notifyWrap'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { usePermissions } from '@/context/PermissionContext'
import { productSchemaFor, validateForm } from '@/utils/formSchemas'
import { genClientUuid } from '@/offline/clientUuid'
import { isNetworkError } from '@/offline/isNetworkError'
import { markOffline } from '@/offline/networkGuard'
import { PRODUCT_CREATE_KEY, PRODUCT_UPDATE_KEY } from '@/offline/mutationDefaults'
import {
  applyOptimisticProductCreate,
  applyOptimisticProductUpdate,
  buildPendingProductRow,
  clearOptimisticProduct,
  clearProductPendingFlag,
  findProductInCache,
  restoreProductRow,
  serializeProductPayload,
} from '@/offline/optimisticWarehouse'
import {
  STOCK_UNITS,
  isMeasureUnit,
  isPackagedUnit,
  normalizeStockUnit,
  perPieceFromBox,
  stockUnitPlural,
  stockUnitShort,
  unitsPerLabel,
} from '@/utils/stockUnit'

function RequiredMark() {
  return <span className="text-destructive" aria-hidden="true">*</span>
}

export function ProductModal({ open, onOpenChange, product, onSuccess, categories, currencies = [] }) {
  const { session } = useSession()
  const { businessId } = useBusiness() // Obtener businessId del contexto
  const { hasPermission } = usePermissions()
  const queryClient = useQueryClient()
  const requeueGuardRef = useRef(new Set())
  const userId = session?.user?.id
  const [loading, setLoading] = useState(false)
  const [barcodeBusy, setBarcodeBusy] = useState(false)
  const [cameraOpen, setCameraOpen] = useState(false)
  const defaultCurrency = currencies.find(c => c.is_default)?.code || (currencies.length > 0 ? currencies[0].code : 'USD')

  const emptyForm = () => ({
    name: '',
    category: '',
    unit_price: '',
    currency: defaultCurrency,
    is_for_sale: true,
    sale_quota: '',
    stock_unit: 'unit',
    units_per_box: '',
    stock: 0,
    min_stock: 5,
    max_stock: '',
    sku: '',
    barcode: '',
    track_lot: false,
    track_serial: false,
    track_expiry: false,
    issue_strategy: 'none',
  })

  const [formData, setFormData] = useState(emptyForm)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [errors, setErrors] = useState({})
  const [advancedOpen, setAdvancedOpen] = useState(false)
  // Con stock o costo registrado la unidad no se puede cambiar: «3 sacos» pasaría a «3 lb»
  // con el costo y el precio en la unidad equivocada.
  const unitLocked = !!product && (Number(product.stock) !== 0 || Number(product.avg_cost) > 0)
  const countShort = stockUnitShort(formData.stock_unit)
  const countPlural = stockUnitPlural(formData.stock_unit)
  const packaged = isPackagedUnit(formData.stock_unit)
  const measure = isMeasureUnit(formData.stock_unit)
  const pieceHint = packaged
    ? perPieceFromBox(formData.unit_price, formData.units_per_box)
    : null

  const quotaPreview = parseSaleQuota(formData.sale_quota, formData.stock)
  const stockNum = Number(formData.stock)
  const stockKnown = Number.isFinite(stockNum) && stockNum > 0
  const quotaHint = quotaPreview.value == null
    ? 'Hoy se ofrece todo tu stock a los clientes. Escribe una cantidad si solo quieres vender una parte; el resto queda para uso interno.'
    : stockKnown
      ? `De ${stockNum} ${countPlural} en almacén, ${Math.min(quotaPreview.value, stockNum)} se ofrecen a clientes (Mostrador y tienda web); el resto queda para uso interno.`
      : `Se ofrecerán hasta ${quotaPreview.value} ${countPlural} a clientes (Mostrador y tienda web) cuando haya stock.`

  useEffect(() => {
    setErrors({})
    if (product) {
      setFormData({
        name: product.name,
        category: product.category,
        unit_price: product.unit_price,
        currency: product.currency || defaultCurrency,
        is_for_sale: product.is_for_sale !== false,
        sale_quota: product.sale_quota ?? '',
        stock_unit: normalizeStockUnit(product.stock_unit),
        units_per_box: product.units_per_box ?? '',
        stock: product.stock,
        min_stock: product.min_stock || 5,
        max_stock: product.max_stock ?? '',
        sku: product.sku || '',
        barcode: product.barcode || '',
        track_lot: !!product.track_lot,
        track_serial: !!product.track_serial,
        track_expiry: !!product.track_expiry,
        issue_strategy: product.issue_strategy || 'none',
      })
    } else {
      setFormData(emptyForm())
    }
  }, [product, open, defaultCurrency])

  const createMutation = useMutation({
    mutationKey: PRODUCT_CREATE_KEY,
    onMutate: async (vars) => {
      const payload = vars?.payload || {}
      const clientUuid = payload.client_uuid
      if (clientUuid && !requeueGuardRef.current.has(clientUuid)) {
        applyOptimisticProductCreate(
          queryClient,
          buildPendingProductRow(payload, { userId, businessId }),
        )
      }
      if (!onlineManager.isOnline()) notifyOfflineQueued('Producto')
      return { clientUuid }
    },
    onSuccess: (_d, _v, ctx) => {
      if (ctx?.clientUuid) requeueGuardRef.current.delete(ctx.clientUuid)
      onSuccess?.({ created: true, product: _d || null })
    },
    onError: (error, vars, ctx) => {
      const uuid = ctx?.clientUuid || vars?.payload?.client_uuid
      if (isNetworkError(error)) {
        markOffline()
        notifyOfflineQueued('Producto')
        if (uuid && !requeueGuardRef.current.has(uuid)) {
          requeueGuardRef.current.add(uuid)
          queueMicrotask(() => createMutation.mutate(vars))
        }
        return
      }
      if (uuid) requeueGuardRef.current.delete(uuid)
      clearOptimisticProduct(queryClient, uuid)
      notify.error(getSupabaseErrorMessage(error))
    },
  })

  const updateMutation = useMutation({
    mutationKey: PRODUCT_UPDATE_KEY,
    onMutate: async (vars) => {
      const id = vars?.id
      const previous = findProductInCache(queryClient, id)
      const offline = !onlineManager.isOnline()
      if (previous && !requeueGuardRef.current.has(`prod-upd-${id}`)) {
        // Solo marcar "por sincronizar" si realmente no hay red.
        applyOptimisticProductUpdate(queryClient, id, vars?.payload || {}, { pending: offline })
      }
      if (offline) notifyOfflineQueued('Producto')
      return { id, previous, offline }
    },
    onSuccess: (_d, _v, ctx) => {
      if (ctx?.id != null) {
        requeueGuardRef.current.delete(`prod-upd-${ctx.id}`)
        clearProductPendingFlag(queryClient, ctx.id)
      }
      onSuccess?.({ created: false })
    },
    onError: (error, vars, ctx) => {
      const id = ctx?.id ?? vars?.id
      const key = `prod-upd-${id}`
      if (isNetworkError(error)) {
        markOffline()
        notifyOfflineQueued('Producto')
        // Ahora sí: queda en cola → mostrar pendiente.
        if (id != null) {
          applyOptimisticProductUpdate(queryClient, id, vars?.payload || {}, { pending: true })
        }
        if (id != null && !requeueGuardRef.current.has(key)) {
          requeueGuardRef.current.add(key)
          queueMicrotask(() => updateMutation.mutate(vars))
        }
        onSuccess?.({ created: false })
        return
      }
      requeueGuardRef.current.delete(key)
      restoreProductRow(queryClient, id, ctx?.previous)
      notify.error(getSupabaseErrorMessage(error))
    },
  })

  const generateBarcode = async () => {
    setBarcodeBusy(true)
    try {
      const code = await nextInternalBarcode(userId, businessId)
      if (code) setFormData((prev) => ({ ...prev, barcode: code }))
    } finally {
      setBarcodeBusy(false)
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    const priceForValidation = formData.is_for_sale
      ? String(formData.unit_price ?? '')
      : String(formData.unit_price === '' || formData.unit_price == null ? '0' : formData.unit_price)
    const validation = validateForm(productSchemaFor(measure, { forSale: !!formData.is_for_sale, packaged }), {
      name: formData.name,
      category: formData.category || '',
      unit_price: priceForValidation,
      currency: formData.currency,
      units_per_box: String(formData.units_per_box ?? ''),
      stock: String(formData.stock ?? ''),
      min_stock: String(formData.min_stock ?? '')
    })
    const quota = formData.is_for_sale
      ? parseSaleQuota(formData.sale_quota, formData.stock)
      : { value: null, error: null, warning: null }
    if (!validation.success || quota.error) {
      const found = {
        ...(validation.success ? {} : validation.errors),
        ...(quota.error ? { sale_quota: quota.error } : {}),
      }
      setErrors(found)
      // Mínimo y cupo viven en «Más opciones»: ábrela para que el error se vea.
      if (found.min_stock || found.sale_quota) setAdvancedOpen(true)
      return
    }
    setErrors({})

    const payload = serializeProductPayload({
      ...formData,
      is_for_sale: !!formData.is_for_sale,
      sale_quota: quota.value,
      unit_price: formData.is_for_sale ? Number(formData.unit_price) : Number(priceForValidation),
      // Un producto nuevo siempre nace con stock 0: el stock entra por «Recibir» (con comprobante).
      stock: product ? Number(formData.stock) : 0,
      min_stock: formData.min_stock === '' || formData.min_stock == null ? 0 : Number(formData.min_stock),
      max_stock: formData.max_stock === '' || formData.max_stock == null ? null : Number(formData.max_stock),
    })

    if (product) {
      // El stock no se edita aquí (solo vía movimientos).
      onOpenChange(false)
      updateMutation.mutate({
        id: product.id,
        payload,
        userId,
        businessId,
      })
      return
    }

    if (!payload.client_uuid) payload.client_uuid = genClientUuid()
    onOpenChange(false)
    createMutation.mutate({ payload, userId, businessId })
  }

  const handleDelete = async () => {
    if (!onlineManager.isOnline()) {
      notify.warning('Sin conexión no se pueden eliminar productos. Reconecta e inténtalo de nuevo.')
      setConfirmOpen(false)
      return
    }
    setLoading(true)
    try {
      await deleteProduct(product.id, userId, businessId) // Pasar ambos IDs
      onSuccess()
    } catch (error) {
      const msg = getSupabaseErrorMessage(error)
      notify.error(msg)
    } finally {
      setLoading(false)
      setConfirmOpen(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => {
      onOpenChange(nextOpen)
      if (!nextOpen) {
        setFormData(emptyForm())
        setConfirmOpen(false)
      }
    }}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{product ? 'Editar producto' : 'Nuevo producto'}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-1.5">
            <Label htmlFor="product-name">Nombre <RequiredMark /></Label>
            <Input
              id="product-name"
              
              value={formData.name}
              onChange={e => setFormData({ ...formData, name: e.target.value })}
              aria-invalid={!!errors.name}
            />
            {errors.name && <p className="text-xs text-destructive">{errors.name}</p>}
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-border/80 px-3 py-2.5">
            <div className="min-w-0">
              <Label htmlFor="is-for-sale" className="text-sm font-medium">
                Se vende al cliente
              </Label>
              <p className="text-xs text-muted-foreground leading-snug">
                Apágalo si es solo para uso interno (cocina, buffet, insumos).
              </p>
            </div>
            <Switch
              id="is-for-sale"
              className="shrink-0"
              checked={formData.is_for_sale}
              onCheckedChange={(checked) => {
                setFormData({ ...formData, is_for_sale: checked })
                // El precio solo es obligatorio si se vende: al apagarlo, su aviso ya no aplica.
                if (!checked) setErrors((prev) => ({ ...prev, unit_price: undefined }))
              }}
            />
          </div>

          <div className={packaged ? 'grid gap-3 sm:grid-cols-2' : 'grid gap-3'}>
            <div className="grid gap-1.5 min-w-0 content-start">
              <Label className="min-h-5" htmlFor="stock-unit">Se cuenta y se vende por <RequiredMark /></Label>
              <Select
                disabled={unitLocked}
                value={formData.stock_unit}
                onValueChange={(v) => setFormData({
                  ...formData,
                  stock_unit: v,
                  units_per_box: isPackagedUnit(v) ? formData.units_per_box : '',
                })}
              >
                <SelectTrigger id="stock-unit" >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STOCK_UNITS.map((u) => (
                    <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {unitLocked && (
                <p className="text-[11px] leading-snug text-muted-foreground">
                  No se puede cambiar: ya tiene existencias o costo registrados. Para vender en otra unidad, crea un producto nuevo y recíbelo ahí.
                </p>
              )}
            </div>
            {packaged && (
              <div className="grid gap-1.5 min-w-0 content-start">
                <Label className="min-h-5" htmlFor="units-per-box">{unitsPerLabel(formData.stock_unit)} <RequiredMark /></Label>
                <Input
                  id="units-per-box"
                  type="number"
                  inputMode="numeric"
                  min="1"
                  step="1"
                  
                  placeholder="Ej. 24"
                  value={formData.units_per_box}
                  onChange={(e) => setFormData({ ...formData, units_per_box: e.target.value })}
                  aria-invalid={!!errors.units_per_box}
                />
                {errors.units_per_box && <p className="text-xs text-destructive">{errors.units_per_box}</p>}
                <p className="text-[11px] leading-snug text-muted-foreground">
                  Cuántas piezas trae cada {countShort}. Solo informativo: aquí se vende por {countShort}.
                </p>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 items-end gap-3">
            <div className="grid gap-1.5 min-w-0 content-end">
              <Label className="min-h-5" htmlFor="product-price">
                {formData.is_for_sale
                  ? <>{`Precio de venta por ${countShort}`} <RequiredMark /></>
                  : `Precio ref. / ${countShort}`}
              </Label>
              <Input
                id="product-price"
                type="number"
                step="0.01"
                
                value={formData.unit_price}
                onChange={e => setFormData({ ...formData, unit_price: e.target.value })}
                aria-invalid={!!errors.unit_price}
                disabled={!formData.is_for_sale}
              />
              {errors.unit_price && <p className="text-xs text-destructive">{errors.unit_price}</p>}
              {pieceHint != null && formData.is_for_sale && (
                <p className="text-[11px] text-muted-foreground">
                  ≈ {pieceHint} {formData.currency} por pieza
                </p>
              )}
            </div>
            <div className="grid gap-1.5 min-w-0 content-end">
              <Label className="min-h-5" htmlFor="product-currency">Moneda <RequiredMark /></Label>
              <Select
                value={formData.currency}
                onValueChange={v => setFormData({ ...formData, currency: v })}
              >
                <SelectTrigger id="product-currency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {currencies.map(c => (
                    <SelectItem key={c.code} value={c.code}>{c.code}</SelectItem>
                  ))}
                  {currencies.length === 0 && <SelectItem value="USD">USD</SelectItem>}
                </SelectContent>
              </Select>
            </div>
          </div>

          {product && (
            <div className="grid gap-1.5 min-w-0 content-start">
              <Label className="min-h-5">{`Existencias (${countPlural})`}</Label>
              <Input
                type="number"
                
                value={formData.stock}
                disabled
                readOnly
              />
              <p className="text-[11px] text-muted-foreground">
                El stock cambia con Recibir y los movimientos. Costo de entrada = por {countShort}.
              </p>
            </div>
          )}
          {!product && (
            <p className="rounded-lg bg-muted/50 px-3 py-2 text-xs leading-snug text-muted-foreground">
              El producto empieza con stock 0. Al guardarlo podrás cargar el stock con <strong className="font-medium text-foreground">Recibir</strong>, que deja comprobante y costo.
            </p>
          )}

          <Button
            type="button"
            variant="outline"
            className="h-auto min-h-11 w-full justify-between whitespace-normal px-3 py-2 text-left text-sm font-semibold text-foreground"
            aria-expanded={advancedOpen}
            aria-controls="producto-mas-opciones"
            onClick={() => setAdvancedOpen((v) => !v)}
          >
            <span>
              {advancedOpen ? 'Menos opciones' : 'Más opciones'}
              <span className="mt-0.5 block font-normal text-sm text-foreground/75">categoría, códigos, aviso de mínimo, cupo, lotes</span>
            </span>
            <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 transition-transform ${advancedOpen ? 'rotate-180' : ''}`} />
          </Button>

          {advancedOpen && (
            <div id="producto-mas-opciones" className="space-y-3 rounded-lg border border-border/80 bg-muted/20 p-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-3">
              <div className="grid gap-1.5 min-w-0">
                <Label>Código interno</Label>
                <div className="flex h-11 gap-2">
                  <Input
                    className="min-w-0"
                    value={formData.sku}
                    onChange={e => setFormData({ ...formData, sku: e.target.value })}
                    placeholder="PRD-0001"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    className="shrink-0 px-3"
                    onClick={() => setFormData({ ...formData, sku: generateProductSku(formData.name) })}
                  >
                    Generar
                  </Button>
                </div>
              </div>
              <div className="grid gap-1.5 min-w-0">
                <Label htmlFor="product-barcode">Código de barras</Label>
                <div className="flex gap-2">
                  <Input
                    id="product-barcode"
                    className="min-w-0 flex-1"
                    value={formData.barcode}
                    onChange={e => setFormData({ ...formData, barcode: e.target.value.trim() })}
                    // La pistola lectora termina con Enter: que rellene el campo, no guarde el formulario.
                    onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }}
                    placeholder="Escanéalo o genera uno"
                    inputMode="numeric"
                    autoComplete="off"
                  />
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
                  <Button
                    type="button"
                    variant="outline"
                    className="shrink-0 px-3"
                    disabled={barcodeBusy}
                    onClick={generateBarcode}
                  >
                    Generar
                  </Button>
                </div>
                {barcodeWarning(formData.barcode) && (
                  <p className="text-xs text-warning">{barcodeWarning(formData.barcode)}</p>
                )}
              </div>
            </div>

            <div className="grid gap-1.5">
              <Label>Categoría</Label>
              <Select
                value={formData.category}
                onValueChange={v => setFormData({ ...formData, category: v })}
              >
                <SelectTrigger >
                  <SelectValue placeholder="Selecciona una categoría" />
                </SelectTrigger>
                <SelectContent>
                  {categories && categories.length > 0 ? categories.map(c => (
                    <SelectItem key={c.name} value={c.name}>{c.name}</SelectItem>
                  )) : <SelectItem value="General">General</SelectItem>}
                </SelectContent>
              </Select>
            </div>

              <div className="grid gap-1.5 min-w-0 content-start">
                <Label className="min-h-5" htmlFor="min-stock">
                  {`Avisarme cuando queden menos de (${countPlural})`}
                </Label>
                <Input
                  id="min-stock"
                  type="number"
                  
                  step={measure ? 'any' : undefined}
                  inputMode={measure ? 'decimal' : undefined}
                  value={formData.min_stock}
                  onChange={e => setFormData({ ...formData, min_stock: e.target.value })}
                  aria-invalid={!!errors.min_stock}
                />
                {errors.min_stock && <p className="text-xs text-destructive">{errors.min_stock}</p>}
              </div>
              {formData.is_for_sale && (
                <div className="grid gap-1.5 min-w-0 content-start">
                  <Label className="min-h-5" htmlFor="sale-quota">
                    {`Limitar lo que ven los clientes (${countPlural})`}
                  </Label>
                  <Input
                    id="sale-quota"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="any"
                    
                    placeholder="Todo el stock"
                    value={formData.sale_quota}
                    onChange={(e) => setFormData({ ...formData, sale_quota: e.target.value })}
                    aria-invalid={!!errors.sale_quota}
                  />
                  {errors.sale_quota && <p className="text-xs text-destructive">{errors.sale_quota}</p>}
                  {!errors.sale_quota && quotaPreview.warning && (
                    <p className="text-[11px] leading-snug text-warning">{quotaPreview.warning}</p>
                  )}
                  <p className="text-[11px] leading-snug text-muted-foreground">{quotaHint}</p>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-1.5 min-w-0">
                  <Label className="min-h-5">Existencias máximas</Label>
                  <Input
                    type="number"
                    min="0"
                    
                    value={formData.max_stock}
                    onChange={e => setFormData({ ...formData, max_stock: e.target.value })}
                  />
                </div>
                <div className="grid gap-1.5 min-w-0">
                  <Label className="min-h-5">Estrategia de salida</Label>
                  <Select
                    value={formData.issue_strategy}
                    onValueChange={v => setFormData({ ...formData, issue_strategy: v })}
                  >
                    <SelectTrigger >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Ninguna</SelectItem>
                      <SelectItem value="fifo">FIFO</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    checked={formData.track_lot}
                    onChange={e => setFormData({ ...formData, track_lot: e.target.checked })}
                  />
                  Lote
                </label>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    checked={formData.track_serial}
                    onChange={e => setFormData({ ...formData, track_serial: e.target.checked })}
                  />
                  Serie
                </label>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    checked={formData.track_expiry}
                    onChange={e => setFormData({ ...formData, track_expiry: e.target.checked })}
                  />
                  Caducidad
                </label>
              </div>
            </div>
          )}

          {/* Móvil: Guardar a todo el ancho, debajo Cancelar y Eliminar en una fila de igual tamaño.
              Desktop: Eliminar a la izquierda; Cancelar y Guardar a la derecha. */}
          <DialogFooter className="mt-6 grid w-full grid-cols-2 gap-2 space-x-0 sm:flex sm:items-center sm:justify-between sm:gap-3">
            <Button
              type="submit"
              className="col-span-2 w-full sm:order-3 sm:w-auto"
              loading={loading || createMutation.isPending || updateMutation.isPending}
            >
              {loading || createMutation.isPending || updateMutation.isPending ? 'Guardando...' : 'Guardar'}
            </Button>
            <Button
              type="button"
              variant="outline"
              className={`w-full sm:order-2 sm:ml-auto sm:w-auto ${product && hasPermission('warehouse.delete') ? '' : 'col-span-2'}`}
              onClick={() => onOpenChange(false)}
              disabled={loading || updateMutation.isPending}
            >
              Cancelar
            </Button>
            {product && hasPermission('warehouse.delete') ? (
              <Button
                type="button"
                variant="destructive"
                className="w-full sm:order-1 sm:w-auto"
                onClick={() => setConfirmOpen(true)}
                disabled={loading || updateMutation.isPending}
              >
                Eliminar
              </Button>
            ) : null}
          </DialogFooter>
        </form>
      </DialogContent>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Confirmar eliminación"
        description="¿Deseas eliminar este producto? Esta acción no se puede deshacer."
        confirmText="Eliminar"
        cancelText="Cancelar"
        tone="destructive"
        onConfirm={handleDelete}
        loading={loading}
      />
      <BarcodeScannerDialog
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onDetect={(code) => setFormData((prev) => ({ ...prev, barcode: code }))}
      />
    </Dialog>
  )
}