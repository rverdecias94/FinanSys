/* eslint-disable react/prop-types */
import { useMemo, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'
import { isDuplicateCodeError, isPlanBlockedError, saveStoreCoupon, saveStoreOffer } from '@/services/storeOffers'
import { formatCatalogPrice } from '@/utils/publicCatalog'
import { stockUnitShort } from '@/utils/stockUnit'
import {
  normalizeCouponCode, offerMargin, offerPercent, offerStatus, productsBelowCost, validateCoupon, validateOffer,
} from '@/utils/storeOffers'

const saveError = (err) => notify.error(
  isPlanBlockedError(err) ? 'Las ofertas y los cupones son del plan Élite.' : getSupabaseErrorMessage(err),
)

function Field({ id, label, optional = false, error, hint, children }) {
  return (
    <div className="grid min-w-0 content-start gap-1.5">
      <Label className="min-h-5" htmlFor={id}>
        {label}
        {optional
          ? <span className="font-normal text-muted-foreground"> (opcional)</span>
          : <span className="text-destructive" aria-hidden="true"> *</span>}
      </Label>
      {children}
      {error
        ? <p id={`${id}-error`} className="text-xs text-destructive">{error}</p>
        : hint && <p className="text-[11px] leading-snug text-muted-foreground">{hint}</p>}
    </div>
  )
}

const invalidProps = (id, error) => ({
  'aria-invalid': Boolean(error),
  ...(error && { 'aria-describedby': `${id}-error` }),
})

function LossWarning({ children }) {
  return (
    <p role="status" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </p>
  )
}

function Footer({ saving, onClose, label }) {
  return (
    <DialogFooter className="gap-2 sm:gap-0">
      <Button type="button" variant="outline" className="min-h-11" onClick={onClose} disabled={saving}>Cancelar</Button>
      <Button type="submit" className="min-h-11" disabled={saving}>
        {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {label}
      </Button>
    </DialogFooter>
  )
}

function useForm(initial) {
  const [form, setForm] = useState(initial)
  const [errors, setErrors] = useState({})
  const set = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }))
    setErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev))
  }
  return { form, set, errors, setErrors }
}

export function OfferDialog({ offer, offers, products, businessId, today, onClose, onSaved }) {
  const { form, set, errors, setErrors } = useForm(() => ({
    productId: offer ? String(offer.product_id) : '',
    price: offer ? String(Number(offer.offer_price)) : '',
    startsOn: offer?.starts_on || today,
    endsOn: offer?.ends_on || '',
  }))
  // Al editar, el producto puede haber salido de la venta: se usa el que trae la propia oferta.
  const product = products.find((p) => String(p.id) === form.productId)
    || (offer && offer.products ? { id: offer.product_id, ...offer.products } : null)
  // Una oferta por producto: los que ya tienen una vigente se editan, no se duplican.
  const available = useMemo(() => {
    const taken = new Set(offers.filter((o) => o.ends_on >= today).map((o) => o.product_id))
    return products.filter((p) => !taken.has(p.id))
  }, [offers, products, today])

  const save = useMutation({
    meta: { silentError: true },
    mutationFn: (value) => saveStoreOffer({ businessId, productId: product.id, value }),
    onSuccess: () => {
      notify.success(offer ? 'Oferta actualizada' : `${product.name} ya tiene su oferta`)
      onSaved()
      onClose()
    },
    onError: saveError,
  })
  const submit = (e) => {
    e.preventDefault()
    if (save.isPending) return
    const { errors: found, value } = validateOffer(form, product)
    if (value) save.mutate(value)
    else setErrors(found)
  }

  const margin = offerMargin(form.price, product)
  const priceNumber = Number(String(form.price).replace(',', '.'))
  const percent = offerPercent(product?.unit_price, priceNumber)
  const unit = stockUnitShort(product?.stock_unit)

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !save.isPending) onClose() }}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>{offer ? 'Editar oferta' : 'Nueva oferta'}</DialogTitle>
          <DialogDescription>
            En tu tienda se verá el precio rebajado y el normal tachado.
          </DialogDescription>
        </DialogHeader>
        <form noValidate className="grid gap-4" onSubmit={submit}>
          {offer ? (
            <p className="min-w-0 break-words font-medium">{product?.name}</p>
          ) : (
            <Field id="offer-product" label="Producto" error={errors.product}>
              <Select value={form.productId} onValueChange={(v) => set('productId', v)}>
                <SelectTrigger id="offer-product" aria-label="Producto" {...invalidProps('offer-product', errors.product)}>
                  <SelectValue placeholder={available.length ? 'Elige un producto' : 'Todos tienen oferta'} />
                </SelectTrigger>
                <SelectContent>
                  {available.map((p) => <SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
          )}

          <Field
            id="offer-price" label={`Precio de oferta${product ? ` (${product.currency || 'USD'})` : ''}`} error={errors.price}
            hint={product && `Precio normal: ${formatCatalogPrice(product.unit_price, product.currency)} por ${unit}${percent != null ? `. Rebaja: ${percent} %` : ''}`}
          >
            <Input
              id="offer-price" inputMode="decimal" placeholder="0" autoComplete="off"
              value={form.price} onChange={(e) => set('price', e.target.value)} {...invalidProps('offer-price', errors.price)}
            />
          </Field>

          <div className="grid gap-4 min-[420px]:grid-cols-2 min-[420px]:gap-3">
            <Field id="offer-start" label="Empieza" error={errors.startsOn}>
              <Input
                id="offer-start" type="date" className="min-w-0"
                value={form.startsOn} onChange={(e) => set('startsOn', e.target.value)} {...invalidProps('offer-start', errors.startsOn)}
              />
            </Field>
            <Field id="offer-end" label="Último día" error={errors.endsOn}>
              <Input
                id="offer-end" type="date" className="min-w-0" min={form.startsOn || today}
                value={form.endsOn} onChange={(e) => set('endsOn', e.target.value)} {...invalidProps('offer-end', errors.endsOn)}
              />
            </Field>
          </div>

          {margin?.kind === 'loss' && (
            <LossWarning>
              Vas a perder {formatCatalogPrice(margin.amount, product.currency)} por {unit}: te costó {formatCatalogPrice(margin.cost, product.currency)}. Puedes guardarla igual.
            </LossWarning>
          )}
          {margin?.kind === 'gain' && percent != null && (
            <p className="text-sm text-muted-foreground">Te quedan {formatCatalogPrice(margin.amount, product.currency)} por {unit}.</p>
          )}
          {margin?.kind === 'unknown' && (
            <p className="text-sm text-muted-foreground">Este producto no tiene costo registrado: no podemos decirte si pierdes dinero.</p>
          )}
          <Footer saving={save.isPending} onClose={onClose} label={offer ? 'Guardar cambios' : 'Crear oferta'} />
        </form>
      </DialogContent>
    </Dialog>
  )
}

const KINDS = [
  { value: 'percent', label: 'Porcentaje' },
  { value: 'amount', label: 'Monto fijo' },
]

export function CouponDialog({ coupon, offers, products, businessId, today, onClose, onSaved }) {
  const currencies = useMemo(
    () => [...new Set([...products.map((p) => p.currency || 'USD'), ...(coupon?.currency ? [coupon.currency] : [])])],
    [products, coupon],
  )
  const text = (v) => (v == null ? '' : String(Number(v)))
  const { form, set, errors, setErrors } = useForm(() => ({
    code: coupon?.code || '',
    kind: coupon?.kind || 'percent',
    value: text(coupon?.value),
    currency: coupon?.currency || currencies[0] || '',
    minPurchase: text(coupon?.min_purchase),
    endsOn: coupon?.ends_on || '',
    maxUses: text(coupon?.max_uses),
  }))
  const percentMode = form.kind === 'percent'

  // Los productos en oferta no admiten cupón: no pueden bajar más.
  const below = useMemo(() => {
    if (!percentMode) return []
    const byId = new Map(products.map((p) => [p.id, p]))
    const onOffer = new Set(offers
      .filter((o) => offerStatus(o, byId.get(o.product_id) || o.products, today) === 'active')
      .map((o) => o.product_id))
    return productsBelowCost(products, String(form.value).replace(',', '.'), onOffer)
  }, [form.value, offers, percentMode, products, today])

  const save = useMutation({
    meta: { silentError: true },
    mutationFn: (value) => saveStoreCoupon({ businessId, id: coupon?.id, value }),
    onSuccess: (_d, value) => {
      notify.success(coupon ? 'Cupón actualizado' : `Cupón ${value.code} creado`)
      onSaved()
      onClose()
    },
    onError: (err) => {
      if (isDuplicateCodeError(err)) setErrors({ code: 'Ya tienes un cupón con ese código.' })
      else saveError(err)
    },
  })
  const submit = (e) => {
    e.preventDefault()
    if (save.isPending) return
    const { errors: found, value } = validateCoupon(form, today)
    if (value) save.mutate(value)
    else setErrors(found)
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !save.isPending) onClose() }}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>{coupon ? `Cupón ${coupon.code}` : 'Nuevo cupón'}</DialogTitle>
          <DialogDescription>
            El cliente lo escribe en su carrito. No descuenta productos en oferta ni la mensajería.
          </DialogDescription>
        </DialogHeader>
        <form noValidate className="grid gap-4" onSubmit={submit}>
          {!coupon && (
            <Field id="coupon-code" label="Código" error={errors.code} hint="Solo letras y números, sin espacios. Después no se puede cambiar.">
              <Input
                id="coupon-code" placeholder="Ej. VERANO10" autoComplete="off" autoCapitalize="characters" spellCheck={false}
                value={form.code} onChange={(e) => set('code', normalizeCouponCode(e.target.value))} {...invalidProps('coupon-code', errors.code)}
              />
            </Field>
          )}

          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Tipo de descuento">
            {KINDS.map((k) => (
              <button
                key={k.value} type="button" role="radio" aria-checked={form.kind === k.value}
                onClick={() => { set('kind', k.value); setErrors({}) }}
                className={cn(
                  'min-h-11 rounded-md border px-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  form.kind === k.value ? 'border-primary bg-primary/10 text-foreground' : 'text-muted-foreground hover:bg-muted',
                )}
              >
                {k.label}
              </button>
            ))}
          </div>

          <div className={cn('grid gap-3', !percentMode && 'grid-cols-[minmax(0,1fr)_7rem]')}>
            <Field id="coupon-value" label={percentMode ? 'Descuento (%)' : 'Descuento'} error={errors.value}>
              <Input
                id="coupon-value" inputMode="decimal" placeholder={percentMode ? '10' : '0'} autoComplete="off"
                value={form.value} onChange={(e) => set('value', e.target.value)} {...invalidProps('coupon-value', errors.value)}
              />
            </Field>
            {!percentMode && (
              <Field id="coupon-currency" label="Moneda" error={errors.currency}>
                <Select value={form.currency} onValueChange={(v) => set('currency', v)}>
                  <SelectTrigger id="coupon-currency" aria-label="Moneda"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {currencies.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
            )}
          </div>
          {!percentMode && (
            <Field
              id="coupon-min" label={`Compra mínima${form.currency ? ` (${form.currency})` : ''}`} error={errors.minPurchase}
              hint="Suma de los productos sin oferta en esa moneda."
            >
              <Input
                id="coupon-min" inputMode="decimal" placeholder="0" autoComplete="off"
                value={form.minPurchase} onChange={(e) => set('minPurchase', e.target.value)} {...invalidProps('coupon-min', errors.minPurchase)}
              />
            </Field>
          )}

          <div className="grid gap-4 min-[420px]:grid-cols-2 min-[420px]:gap-3">
            <Field id="coupon-end" label="Último día" error={errors.endsOn}>
              <Input
                id="coupon-end" type="date" className="min-w-0" min={today}
                value={form.endsOn} onChange={(e) => set('endsOn', e.target.value)} {...invalidProps('coupon-end', errors.endsOn)}
              />
            </Field>
            <Field id="coupon-uses" label="Usos máximos" optional error={errors.maxUses} hint="Vacío = sin límite.">
              <Input
                id="coupon-uses" inputMode="numeric" placeholder="Sin límite" autoComplete="off"
                value={form.maxUses} onChange={(e) => set('maxUses', e.target.value)} {...invalidProps('coupon-uses', errors.maxUses)}
              />
            </Field>
          </div>

          {below.length > 0 && (
            <LossWarning>
              Con este descuento venderías por debajo del costo: {below.slice(0, 3).map((p) => p.name).join(', ')}
              {below.length > 3 && ` y ${below.length - 3} más`}. Puedes guardarlo igual.
            </LossWarning>
          )}
          <Footer saving={save.isPending} onClose={onClose} label={coupon ? 'Guardar cambios' : 'Crear cupón'} />
        </form>
      </DialogContent>
    </Dialog>
  )
}
