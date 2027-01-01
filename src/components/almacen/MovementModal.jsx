/* eslint-disable react/prop-types */
import { useRef, useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useSession } from '@/hooks/useSession'
import { useBusiness } from '@/context/BusinessContext'
import { useCurrency } from '@/context/CurrencyContext'
import { onlineManager, useMutation, useQueryClient } from '@tanstack/react-query'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'
import { notifyOfflineQueued } from '@/services/notifyWrap'
import { movementSchemaFor, validateForm } from '@/utils/formSchemas'
import { genClientUuid } from '@/offline/clientUuid'
import { isNetworkError } from '@/offline/isNetworkError'
import { markOffline } from '@/offline/networkGuard'
import { WH_MOVEMENT_CREATE_KEY } from '@/offline/mutationDefaults'
import {
  applyOptimisticMovementCreate,
  applyOptimisticStockDelta,
  buildPendingMovementRow,
  clearOptimisticMovement,
  findProductInCache,
  restoreProductStock,
} from '@/offline/optimisticWarehouse'
import { isMeasureUnit, stockUnitPlural, stockUnitShort } from '@/utils/stockUnit'
import { useFxGate } from '@/context/FxGateContext'

export function MovementModal({ open, onOpenChange, products, onSuccess }) {
  const { session } = useSession()
  const { businessId } = useBusiness()
  const { ensureTodayFx } = useFxGate()
  const { formatCurrency } = useCurrency()
  const queryClient = useQueryClient()
  const requeueGuardRef = useRef(new Set())
  const userId = session?.user?.id
  const effectiveBusinessId = businessId || userId
  const safeProducts = Array.isArray(products) ? products : []
  const [errors, setErrors] = useState({})
  const [formData, setFormData] = useState({
    product_id: '',
    qty: '',
    type: 'in',
    unit_cost: ''
  })

  const selectedProduct = safeProducts.find(p => String(p.id) === String(formData.product_id))
  const countShort = stockUnitShort(selectedProduct?.stock_unit)
  const measure = isMeasureUnit(selectedProduct?.stock_unit)
  const countPlural = stockUnitPlural(selectedProduct?.stock_unit)
  const productCurrency = selectedProduct?.currency
  const currentAvgCost = Number(selectedProduct?.avg_cost) || 0
  const currentStock = Number(selectedProduct?.stock) || 0
  // Vista previa del nuevo costo promedio (WAC estándar, igual que el servidor en una entrada):
  // solo cuando ya hay un costo conocido, para no inventar un número en stock de apertura sin costo.
  const addQty = Number(formData.qty)
  const addCost = Number(formData.unit_cost)
  const newAvgCost = (
    formData.type === 'in'
    && currentAvgCost > 0
    && formData.unit_cost !== ''
    && Number.isFinite(addCost) && addCost >= 0
    && Number.isFinite(addQty) && addQty > 0
  )
    ? (currentStock * currentAvgCost + addQty * addCost) / (currentStock + addQty)
    : null

  const createMutation = useMutation({
    mutationKey: WH_MOVEMENT_CREATE_KEY,
    onMutate: async (vars) => {
      const clientUuid = vars?.client_uuid
      const product = findProductInCache(queryClient, vars.product_id)
        || safeProducts.find((p) => String(p.id) === String(vars.product_id))
      const prevStock = product != null ? Number(product.stock || 0) : null
      const qty = Number(vars.qty)
      const nextStock = vars.type === 'in'
        ? (prevStock ?? 0) + qty
        : Math.max(0, (prevStock ?? 0) - qty)

      if (clientUuid && !requeueGuardRef.current.has(clientUuid)) {
        applyOptimisticStockDelta(queryClient, vars.product_id, vars.type, qty)
        applyOptimisticMovementCreate(
          queryClient,
          buildPendingMovementRow({
            product,
            productId: vars.product_id,
            qty,
            type: vars.type,
            clientUuid,
            unitCost: vars.unit_cost,
            resultingStock: nextStock,
            businessId: effectiveBusinessId,
            userId,
          }),
        )
      }
      if (!onlineManager.isOnline()) notifyOfflineQueued('Movimiento')
      return { clientUuid, productId: vars.product_id, previousStock: prevStock }
    },
    onSuccess: (_data, _vars, ctx) => {
      if (ctx?.clientUuid) requeueGuardRef.current.delete(ctx.clientUuid)
      onSuccess?.()
    },
    onError: (error, vars, ctx) => {
      const uuid = ctx?.clientUuid || vars?.client_uuid
      if (isNetworkError(error)) {
        markOffline()
        notifyOfflineQueued('Movimiento')
        if (uuid && !requeueGuardRef.current.has(uuid)) {
          requeueGuardRef.current.add(uuid)
          queueMicrotask(() => createMutation.mutate(vars))
        }
        onSuccess?.()
        return
      }
      if (uuid) requeueGuardRef.current.delete(uuid)
      clearOptimisticMovement(queryClient, uuid)
      restoreProductStock(queryClient, ctx?.productId ?? vars?.product_id, ctx?.previousStock)
      notify.error(getSupabaseErrorMessage(error))
    },
  })

  const handleSubmit = async (e) => {
    e.preventDefault()
    const validation = validateForm(movementSchemaFor(measure), {
      product_id: formData.product_id,
      type: formData.type,
      qty: String(formData.qty ?? ''),
      unit_cost: String(formData.unit_cost ?? '')
    })
    if (!validation.success) {
      setErrors(validation.errors)
      return
    }
    // Solo productos ya sincronizados (C5: sin remap FK de producto pendiente).
    if (String(formData.product_id).startsWith('pending-')) {
      notify.warning('Este producto aún no se ha sincronizado. Espera a que se suba.')
      return
    }
    if (formData.type === 'out' && selectedProduct && Number(formData.qty) > Number(selectedProduct.stock)) {
      setErrors({ qty: 'La cantidad excede el stock disponible' })
      return
    }
    setErrors({})

    if (formData.type === 'in') {
      try {
        const ok = await ensureTodayFx({ reasonKey: 'warehouse_in' })
        if (!ok) return
      } catch {
        return
      }
    }

    const vars = {
      product_id: Number(formData.product_id),
      qty: Number(formData.qty),
      type: formData.type,
      unit_cost: formData.type === 'in' ? formData.unit_cost : '',
      userId,
      businessId: effectiveBusinessId,
      client_uuid: genClientUuid(),
    }

    onOpenChange(false)
    setFormData({ product_id: '', qty: '', type: 'in', unit_cost: '' })
    createMutation.mutate(vars)
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => {
      onOpenChange(nextOpen)
      if (!nextOpen) {
        setFormData({ product_id: '', qty: '', type: 'in', unit_cost: '' })
        setErrors({})
      }
    }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Movimiento rápido</DialogTitle>
          <DialogDescription>
            Suma o resta stock en segundos, sin papeleo (merma, uso interno, corrección). Deja un comprobante
            automático, pero <strong>sin Informe de Recepción</strong>: si llegó mercancía de un proveedor, usa «Recibir».
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-2">
            <Label>Producto</Label>
            <Select
              value={formData.product_id}
              onValueChange={v => setFormData({ ...formData, product_id: v })}
            >
              <SelectTrigger  aria-invalid={!!errors.product_id}>
                <SelectValue placeholder="Selecciona..." />
              </SelectTrigger>
              <SelectContent>
                {safeProducts
                  .filter((p) => !String(p.id).startsWith('pending-') && !p._pending)
                  .map(p => (
                    <SelectItem key={p.id} value={String(p.id)}>
                      {p.name} (Stock: {p.stock})
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            {errors.product_id && <p className="text-xs text-destructive">{errors.product_id}</p>}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label>Tipo</Label>
              <Select
                value={formData.type}
                onValueChange={v => setFormData({ ...formData, type: v })}
                required
              >
                <SelectTrigger >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="in">Entrada (+)</SelectItem>
                  <SelectItem value="out">Salida (-)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>Cantidad</Label>
              <Input
                type="number"
                min={measure ? '0' : '1'}
                step={measure ? 'any' : undefined}
                inputMode={measure ? 'decimal' : undefined}
                value={formData.qty}
                onChange={e => setFormData({ ...formData, qty: e.target.value })}
                aria-invalid={!!errors.qty}
              />
              {errors.qty && <p className="text-xs text-destructive">{errors.qty}</p>}
            </div>
          </div>

          {formData.type === 'in' && (
            <div className="grid gap-2">
              <Label>
                Costo por {countShort}{productCurrency ? ` en ${productCurrency}` : ''}{' '}
                <span className="text-xs font-normal text-muted-foreground">(opcional)</span>
              </Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                placeholder="0.00"

                value={formData.unit_cost}
                onChange={e => setFormData({ ...formData, unit_cost: e.target.value })}
                aria-invalid={!!errors.unit_cost}
              />
              {errors.unit_cost
                ? <p className="text-xs text-destructive">{errors.unit_cost}</p>
                : (
                  <p className="text-xs text-muted-foreground">
                    Debe ser el costo de <strong>1 {countShort}</strong> (la misma unidad del producto).
                    Si lo indicas, se recalcula el <strong>costo promedio</strong> (no el precio de venta).
                  </p>
                )}
              {newAvgCost != null && (
                <p className="text-xs font-medium text-primary">
                  Nuevo costo promedio ≈ {formatCurrency(newAvgCost, productCurrency)}
                </p>
              )}
            </div>
          )}

          {selectedProduct && (
            <div className="rounded-lg border bg-muted/40 p-3 text-sm">
              <div className="font-medium text-foreground">{selectedProduct.name}</div>
              <dl className="mt-1.5 space-y-1 text-muted-foreground">
                <div className="flex items-center justify-between gap-2">
                  <dt>Precio de venta</dt>
                  <dd className="tabular-nums text-foreground">
                    {selectedProduct.is_for_sale === false
                      ? 'Uso interno'
                      : formatCurrency(selectedProduct.unit_price, productCurrency)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt>Costo promedio</dt>
                  <dd className="tabular-nums text-foreground">
                    {currentAvgCost > 0 ? formatCurrency(currentAvgCost, productCurrency) : '—'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt>Existencias actuales</dt>
                  <dd className="tabular-nums text-foreground">{selectedProduct.stock} {countPlural}</dd>
                </div>
              </dl>
              {formData.type === 'out' && Number(formData.qty) > selectedProduct.stock && (
                <span className="mt-1.5 block font-medium text-destructive">La cantidad excede el stock disponible</span>
              )}
            </div>
          )}

          <div className="flex justify-end pt-4">
            <Button type="submit" loading={createMutation.isPending}>
              {createMutation.isPending ? 'Registrando...' : 'Confirmar'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
