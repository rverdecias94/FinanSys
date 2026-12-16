/* eslint-disable react/prop-types */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, ImagePlus, Loader2, Minus, Pencil, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { cn } from '@/lib/utils'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'
import { uploadProductImage } from '@/services/store'
import {
  createPreparedProduct,
  deletePreparedProduct,
  isPreparedDeleteBlocked,
  isPreparedMissingError,
  setPreparedCounter,
  updatePreparedProduct,
} from '@/services/preparedProducts'
import {
  DEFAULT_PREPARED_LOW_QTY,
  PREPARED_CATEGORIES,
  SALE_CHANNELS,
  normalizeSaleChannel,
  parseCounter,
  preparedRemainingLabel,
  preparedStatus,
  validatePreparedForm,
} from '@/utils/preparedProducts'
import { PREPARED_STOCK_UNITS, stockUnitPlural, stockUnitShort } from '@/utils/stockUnit'

const EMPTY_FORM = {
  name: '',
  price: '',
  currency: '',
  category: 'Comida',
  stock_unit: 'portion',
  counter: '',
  sale_channel: 'all',
  min_stock: '',
  cost: '',
  is_for_sale: true,
}

function formFromProduct(product, defaultCurrency) {
  if (!product) return { ...EMPTY_FORM, currency: defaultCurrency }
  return {
    name: product.name || '',
    price: product.unit_price != null ? String(product.unit_price) : '',
    currency: product.currency || defaultCurrency,
    category: product.category || 'Comida',
    stock_unit: product.stock_unit || 'portion',
    counter: undefined, // en edición el contador se ajusta aparte («Actualizar hoy»)
    sale_channel: normalizeSaleChannel(product.sale_channel),
    min_stock: product.min_stock != null && Number(product.min_stock) !== DEFAULT_PREPARED_LOW_QTY ? String(product.min_stock) : '',
    cost: Number(product.avg_cost) > 0 ? String(product.avg_cost) : '',
    is_for_sale: product.is_for_sale !== false,
  }
}

/** Estilo del aviso «Quedan N»: rojo agotado, ámbar poco, neutro de sobra. */
export function preparedPillClass(kind) {
  if (kind === 'out') return 'bg-destructive/10 text-destructive'
  if (kind === 'low') return 'bg-warning/15 text-warning'
  return 'bg-muted text-muted-foreground'
}

export function PreparedStatusPill({ product, className }) {
  const status = preparedStatus(product)
  const label = preparedRemainingLabel(
    product,
    stockUnitShort(product.stock_unit),
    stockUnitPlural(product.stock_unit),
  )
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums',
        preparedPillClass(status.kind),
        className,
      )}
      role="status"
    >
      <span className="truncate">{label}</span>
    </span>
  )
}

/** «Actualizar hoy»: fija el contador (no suma). «Agotado» lo deja en 0. */
export function PreparedCounterEditor({ product, businessId, productsKey }) {
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [error, setError] = useState(null)
  const inputRef = useRef(null)

  const mutation = useMutation({
    mutationFn: (next) => setPreparedCounter(product.id, next, businessId),
    onSuccess: (_row, next) => {
      queryClient.invalidateQueries({ queryKey: productsKey })
      notify.success(next === 0 ? `${product.name}: agotado` : `${product.name}: quedan ${next}`)
      setEditing(false)
    },
    onError: (err) => notify.error(getSupabaseErrorMessage(err)),
  })

  useEffect(() => {
    if (editing) inputRef.current?.focus()
  }, [editing])

  const open = () => {
    setValue(String(Number(product.stock) || 0))
    setError(null)
    setEditing(true)
  }

  const save = () => {
    const parsed = parseCounter(value)
    if (parsed.error) {
      setError(parsed.error)
      return
    }
    setError(null)
    mutation.mutate(parsed.value)
  }

  const unitPlural = stockUnitPlural(product.stock_unit)

  if (!editing) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <PreparedStatusPill product={product} />
        <Button type="button" size="sm" variant="outline" onClick={open}>
          Actualizar hoy
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
      <Label htmlFor={`counter-${product.id}`} className="text-xs">
        ¿Cuántos tienes hoy?
      </Label>
      <div className="flex items-center gap-2">
        <Input
          id={`counter-${product.id}`}
          ref={inputRef}
          value={value}
          inputMode="decimal"
          className="min-w-0 flex-1"
          aria-invalid={Boolean(error)}
          onChange={(e) => { setValue(e.target.value); setError(null) }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save() } }}
        />
        <span className="max-w-[40%] shrink-0 truncate text-sm text-muted-foreground">{unitPlural}</span>
      </div>
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" className="min-w-[7rem] flex-1" onClick={save} disabled={mutation.isPending}>
          {mutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Check className="h-4 w-4" aria-hidden="true" />}
          Guardar
        </Button>
        <Button
          type="button"
          variant="outline"
          
          onClick={() => mutation.mutate(0)}
          disabled={mutation.isPending}
        >
          <Minus className="h-4 w-4" aria-hidden="true" />
          Agotado
        </Button>
        <Button type="button" variant="ghost"  onClick={() => setEditing(false)} disabled={mutation.isPending}>
          Cancelar
        </Button>
      </div>
    </div>
  )
}

export function PreparedEditButton({ product, onEdit }) {
  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      className="h-9 w-9 shrink-0"
      onClick={() => onEdit(product)}
      aria-label={`Editar ${product.name}`}
    >
      <Pencil className="h-4 w-4" aria-hidden="true" />
    </Button>
  )
}

export function PreparedProductDialog({ open, onOpenChange, product, businessId, currencies = [], productsKey }) {
  const queryClient = useQueryClient()
  const defaultCurrency = useMemo(
    () => currencies.find((c) => c.is_default)?.code || currencies[0]?.code || 'CUP',
    [currencies],
  )
  const editing = Boolean(product)
  const [form, setForm] = useState(() => formFromProduct(product, defaultCurrency))
  const [errors, setErrors] = useState({})
  const [photo, setPhoto] = useState(null)
  const [photoUrl, setPhotoUrl] = useState(null)
  const [showMore, setShowMore] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    if (!open) return
    const next = formFromProduct(product, defaultCurrency)
    setForm(next)
    setErrors({})
    setPhoto(null)
    setShowMore(Boolean(next.min_stock || next.cost))
  }, [open, product, defaultCurrency])

  useEffect(() => {
    if (!photo) { setPhotoUrl(null); return undefined }
    const url = URL.createObjectURL(photo)
    setPhotoUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [photo])

  const set = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }))
    setErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev))
  }

  const saveMutation = useMutation({
    // onError ya muestra el aviso (o el mensaje en cada campo): sin el toast genérico de main.jsx.
    meta: { silentError: true },
    mutationFn: async () => {
      const { errors: errs, payload } = validatePreparedForm(form, { requireCounter: !editing })
      if (!payload) {
        const err = new Error('validation')
        err.fieldErrors = errs
        throw err
      }
      const body = editing ? { ...payload, is_for_sale: form.is_for_sale } : payload
      const row = editing
        ? await updatePreparedProduct(product.id, body, businessId)
        : await createPreparedProduct(body, businessId)
      if (photo) {
        try {
          await uploadProductImage({ businessId, productId: row.id, file: photo })
        } catch (err) {
          notify.warning(`Se guardó el producto, pero la foto no se pudo subir: ${getSupabaseErrorMessage(err)}`)
        }
      }
      return row
    },
    onSuccess: (row) => {
      queryClient.invalidateQueries({ queryKey: productsKey })
      notify.success(editing ? `${row.name} actualizado` : `${row.name} agregado a tu catálogo`)
      onOpenChange(false)
    },
    onError: (err) => {
      if (err.fieldErrors) {
        setErrors(err.fieldErrors)
        if (err.fieldErrors.min_stock || err.fieldErrors.cost) setShowMore(true)
        return
      }
      notify.error(
        isPreparedMissingError(err)
          ? 'Falta activar los productos elaborados en la base de datos. Avísale a soporte.'
          : getSupabaseErrorMessage(err),
      )
    },
  })

  const deleteMutation = useMutation({
    meta: { silentError: true },
    mutationFn: () => deletePreparedProduct(product.id, businessId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: productsKey })
      notify.success(`${product.name} eliminado`)
      setConfirmDelete(false)
      onOpenChange(false)
    },
    onError: (err) => {
      setConfirmDelete(false)
      notify.error(
        isPreparedDeleteBlocked(err)
          ? 'Este producto ya tiene ventas y no se puede eliminar. Usa «Pausar venta» para quitarlo de la tienda.'
          : getSupabaseErrorMessage(err),
      )
    },
  })

  const busy = saveMutation.isPending || deleteMutation.isPending
  const unitLabel = stockUnitPlural(form.stock_unit)

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }}>
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle>{editing ? 'Editar producto elaborado' : 'Nuevo producto elaborado'}</DialogTitle>
            <DialogDescription>
              Café, comida, postres… Tú pones cuántos tienes cada día. No usa Almacén. Los campos con * son obligatorios.
            </DialogDescription>
          </DialogHeader>

          <form
            noValidate
            className="grid gap-4"
            onSubmit={(e) => { e.preventDefault(); saveMutation.mutate() }}
          >
            <div className="grid min-w-0 content-start gap-1.5">
              <Label className="min-h-5" htmlFor="prep-name">Nombre <span className="text-destructive" aria-hidden="true">*</span></Label>
              <Input
                id="prep-name"
                
                maxLength={80}
                placeholder="Ej. Café con leche"
                value={form.name}
                aria-invalid={Boolean(errors.name)}
                onChange={(e) => set('name', e.target.value)}
              />
              {errors.name && <p className="text-xs text-destructive">{errors.name}</p>}
            </div>

            <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
              <div className="grid min-w-0 content-start gap-1.5">
                <Label className="min-h-5" htmlFor="prep-price">Precio <span className="text-destructive" aria-hidden="true">*</span></Label>
                <Input
                  id="prep-price"
                  
                  inputMode="decimal"
                  placeholder="0"
                  value={form.price}
                  aria-invalid={Boolean(errors.price)}
                  onChange={(e) => set('price', e.target.value)}
                />
                {errors.price && <p className="text-xs text-destructive">{errors.price}</p>}
              </div>
              <div className="grid min-w-0 content-start gap-1.5">
                <Label className="min-h-5">Moneda <span className="text-destructive" aria-hidden="true">*</span></Label>
                <Select value={form.currency} onValueChange={(v) => set('currency', v)}>
                  <SelectTrigger  aria-label="Moneda">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {currencies.map((c) => (
                      <SelectItem key={c.code} value={c.code}>{c.code}</SelectItem>
                    ))}
                    {currencies.length === 0 && <SelectItem value={defaultCurrency}>{defaultCurrency}</SelectItem>}
                  </SelectContent>
                </Select>
                {errors.currency && <p className="text-xs text-destructive">{errors.currency}</p>}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid min-w-0 content-start gap-1.5">
                <Label className="min-h-5">Categoría <span className="text-destructive" aria-hidden="true">*</span></Label>
                <Select value={form.category} onValueChange={(v) => set('category', v)}>
                  <SelectTrigger  aria-label="Categoría">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PREPARED_CATEGORIES.map((c) => (
                      <SelectItem key={c} value={c}>{c}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {errors.category && <p className="text-xs text-destructive">{errors.category}</p>}
              </div>
              <div className="grid min-w-0 content-start gap-1.5">
                <Label className="min-h-5">Se vende por</Label>
                <Select value={form.stock_unit} onValueChange={(v) => set('stock_unit', v)}>
                  <SelectTrigger  aria-label="Se vende por">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PREPARED_STOCK_UNITS.map((u) => (
                      <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {!editing && (
              <div className="grid min-w-0 content-start gap-1.5">
                <Label className="min-h-5" htmlFor="prep-counter">¿Cuántos tienes hoy? <span className="text-destructive" aria-hidden="true">*</span></Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="prep-counter"
                    className="min-w-0 flex-1"
                    inputMode="decimal"
                    placeholder="Ej. 30"
                    value={form.counter}
                    aria-invalid={Boolean(errors.counter)}
                    onChange={(e) => set('counter', e.target.value)}
                  />
                  <span className="max-w-[40%] shrink-0 truncate text-sm text-muted-foreground">{unitLabel}</span>
                </div>
                {errors.counter
                  ? <p className="text-xs text-destructive">{errors.counter}</p>
                  : <p className="text-[11px] leading-snug text-muted-foreground">Baja solo con cada venta. Lo actualizas cuando prepares más.</p>}
              </div>
            )}

            <fieldset className="grid min-w-0 gap-1.5">
              <legend className="min-h-5 text-sm font-medium leading-none">¿Dónde se vende?</legend>
              <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="¿Dónde se vende?">
                {SALE_CHANNELS.map((c) => {
                  const active = form.sale_channel === c.value
                  return (
                    <button
                      key={c.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => set('sale_channel', c.value)}
                      className={cn(
                        'flex h-11 items-center justify-center rounded-md border px-2 text-center text-sm font-medium transition-colors',
                        active
                          ? 'border-primary bg-primary/15 font-semibold text-foreground'
                          : 'border-input bg-background text-muted-foreground hover:bg-muted',
                      )}
                    >
                      {c.label}
                    </button>
                  )
                })}
              </div>
              <p className="text-[11px] leading-snug text-muted-foreground">
                {SALE_CHANNELS.find((c) => c.value === form.sale_channel)?.hint}
              </p>
            </fieldset>

            <div className="grid min-w-0 gap-1.5">
              <Label className="min-h-5">Foto (opcional)</Label>
              <label className="flex h-14 cursor-pointer items-center gap-3 rounded-md border border-dashed px-3 text-sm text-muted-foreground hover:bg-muted/50">
                {photoUrl || product?.image_url ? (
                  <img src={photoUrl || product.image_url} alt="" className="h-10 w-10 shrink-0 rounded-md object-cover" />
                ) : (
                  <ImagePlus className="h-5 w-5 shrink-0" aria-hidden="true" />
                )}
                <span className="min-w-0 truncate">{photo ? photo.name : (product?.image_url ? 'Cambiar foto' : 'Añadir foto')}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  onChange={(e) => setPhoto(e.target.files?.[0] || null)}
                />
              </label>
            </div>

            <div className="grid gap-3">
              <button
                type="button"
                className="w-fit text-left text-sm font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground"
                aria-expanded={showMore}
                onClick={() => setShowMore((v) => !v)}
              >
                {showMore ? 'Menos opciones' : 'Más opciones'}
              </button>
              {showMore && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid min-w-0 content-start gap-1.5">
                    <Label className="min-h-5" htmlFor="prep-min">Avisarme cuando queden</Label>
                    <Input
                      id="prep-min"
                      
                      inputMode="decimal"
                      placeholder={String(DEFAULT_PREPARED_LOW_QTY)}
                      value={form.min_stock}
                      aria-invalid={Boolean(errors.min_stock)}
                      onChange={(e) => set('min_stock', e.target.value)}
                    />
                    {errors.min_stock && <p className="text-xs text-destructive">{errors.min_stock}</p>}
                  </div>
                  <div className="grid min-w-0 content-start gap-1.5">
                    <Label className="min-h-5" htmlFor="prep-cost">Costo estimado por {stockUnitShort(form.stock_unit)}</Label>
                    <Input
                      id="prep-cost"
                      
                      inputMode="decimal"
                      placeholder="Opcional"
                      value={form.cost}
                      aria-invalid={Boolean(errors.cost)}
                      onChange={(e) => set('cost', e.target.value)}
                    />
                    {errors.cost
                      ? <p className="text-xs text-destructive">{errors.cost}</p>
                      : <p className="text-[11px] leading-snug text-muted-foreground">Solo para calcular tu margen.</p>}
                  </div>
                </div>
              )}
            </div>

            {editing && (
              <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
                <div className="min-w-0">
                  <Label htmlFor="prep-active" className="text-sm">A la venta</Label>
                  <p className="text-[11px] leading-snug text-muted-foreground">
                    Apágalo para pausarlo sin borrarlo (por ejemplo, si hoy no lo preparas).
                  </p>
                </div>
                <Switch
                  id="prep-active"
                  className="shrink-0"
                  checked={form.is_for_sale}
                  onCheckedChange={(v) => set('is_for_sale', v)}
                />
              </div>
            )}

            <DialogFooter className="mt-1 gap-2 sm:items-center sm:justify-between sm:space-x-0">
              {editing ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="text-destructive hover:text-destructive sm:mr-auto"
                  onClick={() => setConfirmDelete(true)}
                  disabled={busy}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  Eliminar
                </Button>
              ) : <span />}
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <Button type="button" variant="outline"  onClick={() => onOpenChange(false)} disabled={busy}>
                  <X className="h-4 w-4" aria-hidden="true" />
                  Cancelar
                </Button>
                <Button type="submit"  disabled={busy}>
                  {saveMutation.isPending
                    ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    : <Check className="h-4 w-4" aria-hidden="true" />}
                  {editing ? 'Guardar cambios' : 'Guardar producto'}
                </Button>
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="¿Eliminar este producto?"
        description={`«${product?.name || ''}» se quitará de tu catálogo. Si ya tiene ventas, mejor usa «Pausar venta».`}
        confirmText="Eliminar"
        tone="destructive"
        loading={deleteMutation.isPending}
        onConfirm={() => deleteMutation.mutate()}
      />
    </>
  )
}
