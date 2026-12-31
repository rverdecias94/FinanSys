/* eslint-disable react/prop-types */
import { useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, ChevronDown, FileDown, Plus, Trash2, WifiOff } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CategoryCombobox } from '@/components/finanzas/CategoryCombobox'
import {
  createProduct,
  createWarehouseDocument,
  getPurchaseDefaults,
  getTodayFxSeal,
  savePurchaseDefaults,
  supportsPurchaseUnits,
  supportsReceiptReportFields,
} from '@/services/almacen'
import { serializeProductPayload } from '@/offline/optimisticWarehouse'
import { genClientUuid } from '@/offline/clientUuid'
import { useCurrency } from '@/context/CurrencyContext'
import { convertReceiptLine, describeConversion, parseFactor } from '@/utils/receiveConversion'
import { downloadReceptionReportById } from '@/services/receptionReport'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'
import { useSession } from '@/hooks/useSession'
import { useBusiness } from '@/context/BusinessContext'
import { useFxGate } from '@/context/FxGateContext'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { STOCK_UNITS, isPackagedUnit, stockUnitPlural, stockUnitShort } from '@/utils/stockUnit'
import { validateReceiveHeader, validateReceiveLine } from '@/utils/receiveValidation'
import { RECEIVE_HELP, SUPPLIER_DOC_TYPES, classifyDifference } from '@/utils/warehouseDocs'

let lineSeq = 0
const newLine = () => ({
  key: `l${++lineSeq}`,
  product_id: '',
  qty: '',
  qty_documented: '',
  unit_cost: '',
  // «Es un regalo o donación»: único caso en que se acepta costo 0.
  gift: false,
  lot_text: '',
  // Producto nuevo creado desde aquí (alta mínima: nombre + unidad de venta + precio opcional).
  mode: 'existing',
  new_name: '',
  new_unit: 'unit',
  new_price: '',
  new_currency: '',
  // «Llegó en otra presentación»: se convierte a la unidad base antes de guardar.
  pack_on: false,
  pack_unit: 'sack',
  factor: '',
})

const emptyHeader = {
  partner_name: '',
  supplier_doc_type: 'invoice',
  source_ref: '',
  carrier_name: '',
  delivered_by_name: '',
  received_by_name: '',
  notes: '',
}

const Req = () => <span className="text-destructive" aria-hidden="true"> *</span>

function FieldError({ id, msg }) {
  if (!msg) return null
  return <p id={id} role="alert" className="text-sm font-medium text-destructive">{msg}</p>
}

function DifferenceHint({ documented, received }) {
  if (documented === '' || received === '') return null
  const { diff, kind } = classifyDifference(Number(documented), Number(received))
  if (kind === null || kind === 'ok') return null
  return (
    <p className={`text-xs font-medium ${kind === 'shortage' ? 'text-destructive' : 'text-warning'}`}>
      {kind === 'shortage' ? `Faltan ${Math.abs(diff)}` : `Sobran ${diff}`} respecto al documento
    </p>
  )
}

/**
 * «Recibir mercancía»: entrada formal con proveedor, documento que la ampara y
 * comprobante REC-… (+ Informe de Recepción en PDF). Varios productos por
 * comprobante. Para un ajuste veloz sin papeleo existe «Movimiento rápido».
 */
export function ReceiveGoodsModal({ open, onOpenChange, products = [], onSuccess, initialProductId = null, initialProductIds = null, initialPartner = '' }) {
  const { session } = useSession()
  const { businessId } = useBusiness()
  const { ensureTodayFx } = useFxGate()
  const online = useOnlineStatus()
  const userId = session?.user?.id
  const [loading, setLoading] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [extras, setExtras] = useState(false)
  const [tried, setTried] = useState(false)
  const [showMore, setShowMore] = useState(false)
  const [purchaseUnits, setPurchaseUnits] = useState(false)
  const [header, setHeader] = useState(emptyHeader)
  const [lines, setLines] = useState(() => [newLine()])
  const [result, setResult] = useState(null)
  const [created, setCreated] = useState([])
  const { businessCurrencies, formatCurrency } = useCurrency() || {}
  const currencyCodes = (businessCurrencies || []).map((c) => c.code).filter(Boolean)
  // Moneda propuesta para un producto nuevo: la que más usan los productos que ya tienes
  // (así no queda en USD un negocio que vende en CUP); si no hay, la principal del negocio.
  const defaultCurrency = useMemo(() => {
    const counts = new Map()
    ;(products || []).forEach((p) => { if (p.currency) counts.set(p.currency, (counts.get(p.currency) || 0) + 1) })
    const common = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
    return common
      || (businessCurrencies || []).find((c) => c.is_default)?.code
      || currencyCodes[0]
      || 'USD'
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, businessCurrencies])
  const lastLineRef = useRef(null)

  // Si el producto ya se recibió en sacos/cajas, propone esa presentación (sin pisar lo que se escribió).
  const prefillPresentation = async (lineKey, productId) => {
    const d = await getPurchaseDefaults(productId)
    if (!d) return
    setLines((ls) => ls.map((l) => (
      l.key === lineKey && !l.pack_on && l.factor === ''
        ? { ...l, pack_on: true, pack_unit: d.unit, factor: String(d.factor) }
        : l
    )))
  }

  useEffect(() => {
    if (!open) return
    setHeader({ ...emptyHeader, partner_name: initialPartner || '' })
    setTried(false)
    setShowMore(false)
    // «Recibir ahora» trae un producto; «Qué comprar» trae varios. Cantidad y costo siempre en blanco:
    // se escribe lo que de verdad llegó.
    const ids = initialProductIds?.length ? initialProductIds : (initialProductId ? [initialProductId] : [])
    const initial = ids.length ? ids.map((id) => ({ ...newLine(), product_id: String(id) })) : [newLine()]
    setLines(initial)
    setResult(null)
    setCreated([])
    let alive = true
    supportsReceiptReportFields().then((ok) => { if (alive) setExtras(ok) })
    supportsPurchaseUnits().then((ok) => { if (alive) setPurchaseUnits(ok) })
    // Productos preseleccionados: recuerda su presentación habitual.
    initial.forEach((l) => { if (l.product_id) prefillPresentation(l.key, l.product_id) })
    return () => { alive = false }
  // Solo al abrir: no reiniciar lo que la persona ya escribió si cambia la lista de productos.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const sellable = useMemo(() => {
    const known = (products || []).filter((p) => !String(p.id).startsWith('pending-') && !p._pending)
    const ids = new Set(known.map((p) => String(p.id)))
    return [...known, ...created.filter((p) => !ids.has(String(p.id)))]
  }, [products, created])
  const byId = useMemo(() => new Map(sellable.map((p) => [String(p.id), p])), [sellable])

  const optionsFor = (lineKey) => {
    const taken = new Set(lines.filter((l) => l.key !== lineKey && l.product_id).map((l) => String(l.product_id)))
    return sellable
      .filter((p) => !taken.has(String(p.id)))
      .map((p) => ({ value: String(p.id), label: p.sku ? `${p.name} · ${p.sku}` : p.name }))
  }

  const headerErr = tried ? validateReceiveHeader(header) : { partner: null, ref: null }
  const setLine = (key, patch) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const setH = (patch) => setHeader((h) => ({ ...h, ...patch }))

  const addLine = () => {
    setLines((ls) => [...ls, newLine()])
    requestAnimationFrame(() => lastLineRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }))
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setTried(true)
    const filled = lines.filter((l) => l.product_id || l.qty !== '' || l.new_name.trim() || l.unit_cost !== '')
    if (!filled.length) {
      notify.warning('Añade al menos un producto con su cantidad')
      return
    }
    const headerErr = validateReceiveHeader(header)
    if (headerErr.partner || headerErr.ref) return
    for (const l of filled) {
      const err = validateReceiveLine(l)
      if (err.product || err.qty || err.cost) return
      if (l.new_price !== '' && !(Number(l.new_price) >= 0)) { notify.warning('El precio de venta no es válido'); return }
      if (l.pack_on && parseFactor(l.factor) == null) {
        notify.warning('Indica cuántas unidades trae cada presentación (mayor que cero)')
        return
      }
      if (l.qty_documented !== '' && !(Number(l.qty_documented) >= 0)) {
        notify.warning('La cantidad del documento no puede ser negativa')
        return
      }
    }
    // Tasa del día: si ya está guardada se usa; si falta, se pide aquí (igual que el Movimiento rápido).
    try {
      const ok = await ensureTodayFx({ reasonKey: 'warehouse_in' })
      if (!ok) return
    } catch {
      return
    }
    setLoading(true)
    try {
      const fxUnitsPerBase = await getTodayFxSeal(userId, businessId)
      // 1) Productos nuevos: se crean primero (con stock 0) y la línea pasa a apuntar a su id.
      //    Si algo falla después, la línea ya quedó ligada al producto: no se duplica al reintentar.
      const resolved = []
      const unpriced = []
      for (const l of filled) {
        if (l.mode !== 'new') { resolved.push(l); continue }
        const priced = l.new_price !== ''
        const payload = serializeProductPayload({
          name: l.new_name,
          stock_unit: l.new_unit,
          unit_price: priced ? Number(l.new_price) : 0,
          currency: l.new_currency || defaultCurrency,
          // Sin precio no se ofrece al cliente (evita vender a 0 en Mostrador o tienda).
          is_for_sale: priced,
          stock: 0,
          min_stock: 0,
          client_uuid: genClientUuid(),
        })
        const row = await createProduct(payload, userId, businessId)
        if (!row?.id) throw new Error('No se pudo crear el producto')
        setCreated((c) => [...c, row])
        setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, mode: 'existing', product_id: String(row.id), new_name: '' } : x)))
        if (!priced) unpriced.push(row.name || l.new_name)
        resolved.push({ ...l, mode: 'existing', product_id: String(row.id) })
      }
      // 2) Conversión presentación → unidad base (saco → lb). Stock y costo siempre en base.
      const docLines = resolved.map((l) => {
        const conv = convertReceiptLine({
          qty: l.qty,
          unitCost: l.gift ? 0 : l.unit_cost,
          qtyDocumented: l.qty_documented,
          factor: l.pack_on ? l.factor : null,
        })
        return {
          product_id: Number(l.product_id),
          qty: conv.qty,
          unit_cost: conv.unitCost,
          lot_text: l.lot_text || null,
          // Cómo llegó (6 sacos): solo si la migración de presentación está aplicada.
          ...(purchaseUnits && l.pack_on ? { doc_qty: Number(l.qty), doc_unit: l.pack_unit } : {}),
          ...(extras && conv.qtyDocumented != null ? { qty_documented: conv.qtyDocumented } : {}),
        }
      })
      const res = await createWarehouseDocument({
        docType: 'receipt',
        lines: docLines,
        partnerName: header.partner_name.trim() || null,
        sourceRef: header.source_ref.trim() || null,
        notes: header.notes.trim() || null,
        autoPost: true,
        fxUnitsPerBase,
        ...(extras
          ? {
              supplierDocType: header.source_ref.trim() ? header.supplier_doc_type : null,
              carrierName: header.carrier_name.trim(),
              deliveredByName: header.delivered_by_name.trim(),
              receivedByName: header.received_by_name.trim(),
            }
          : {}),
      })
      if (purchaseUnits) {
        resolved.filter((l) => l.pack_on).forEach((l) => {
          void savePurchaseDefaults(Number(l.product_id), l.pack_unit, parseFactor(l.factor))
        })
      }
      onSuccess?.()
      setResult({ id: res?.document_id, number: res?.doc_number, unpriced })
    } catch (err) {
      notify.error(getSupabaseErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  const handleDownload = async () => {
    if (!result?.id) return
    setDownloading(true)
    try {
      await downloadReceptionReportById(result.id, { userId, businessId })
    } catch (err) {
      notify.error(getSupabaseErrorMessage(err))
    } finally {
      setDownloading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Recibir mercancía</DialogTitle>
          <DialogDescription>{RECEIVE_HELP}</DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-4" data-testid="receive-success">
            <div className="flex items-start gap-3 rounded-lg border border-success/30 bg-success/10 p-4">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-medium">Recepción registrada{result.number ? ` · ${result.number}` : ''}</p>
                <p className="text-sm text-muted-foreground">
                  El stock ya está actualizado. Descarga el Informe de Recepción para firmarlo y archivarlo.
                </p>
              </div>
            </div>
            {result.unpriced?.length > 0 && (
              <p className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
                {`Sin precio de venta: ${result.unpriced.join(', ')}. No se ofrece(n) a los clientes hasta que se lo pongas en su ficha de Productos.`}
              </p>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline"  onClick={() => onOpenChange(false)}>
                Cerrar
              </Button>
              <Button type="button" className="gap-2" loading={downloading} onClick={handleDownload}>
                <FileDown className="h-4 w-4" aria-hidden="true" />
                Descargar Informe de Recepción
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            {!online && (
              <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
                <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Sin conexión. Para recibir con comprobante necesitas internet; si solo quieres sumar stock ahora, usa «Movimiento rápido» (funciona sin conexión).</span>
              </div>
            )}

            <section className="space-y-3">
              <h3 className="text-sm font-semibold">Del proveedor</h3>
              {/* Proveedor, documento y número en una fila (3 columnas desde 768 px; 2 en tablet pequeña). */}
              <div className={extras
                ? 'grid grid-cols-1 items-start gap-3 sm:grid-cols-2 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)]'
                : 'grid grid-cols-1 items-start gap-3 sm:grid-cols-2'}>
              <div className="grid gap-2">
                <Label htmlFor="rcv-partner">Proveedor / origen{header.source_ref.trim() && <Req />}</Label>
                <Input
                  id="rcv-partner"
                  aria-invalid={!!headerErr.partner}
                  aria-describedby={headerErr.partner ? 'rcv-partner-err' : undefined}
                  value={header.partner_name}
                  onChange={(e) => setH({ partner_name: e.target.value })}
                />
                <FieldError id="rcv-partner-err" msg={headerErr.partner} />
              </div>
                {extras && (
                  <div className="grid gap-2">
                    <Label>Documento que ampara</Label>
                    <Select value={header.supplier_doc_type} onValueChange={(v) => setH({ supplier_doc_type: v })}>
                      <SelectTrigger ><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {SUPPLIER_DOC_TYPES.map((t) => (
                          <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <div className="grid gap-2">
                  <Label htmlFor="rcv-ref">{extras ? 'Número' : 'N.º de factura o remisión'}{header.partner_name.trim() && <Req />}</Label>
                  <Input
                    id="rcv-ref"
                    aria-invalid={!!headerErr.ref}
                    aria-describedby={headerErr.ref ? 'rcv-ref-err' : undefined}
                    placeholder="Ej: F-1234"
                    value={header.source_ref}
                    onChange={(e) => setH({ source_ref: e.target.value })}
                  />
                  <FieldError id="rcv-ref-err" msg={headerErr.ref} />
                </div>
              </div>
            </section>

            <section className="space-y-3">
              <h3 className="text-sm font-semibold">Productos recibidos</h3>
              {lines.map((l, i) => {
                const p = byId.get(String(l.product_id))
                const isNew = l.mode === 'new'
                const baseUnit = isNew ? l.new_unit : p?.stock_unit
                const baseKnown = isNew || !!p
                const basePlural = baseKnown ? stockUnitPlural(baseUnit) : ''
                const packOn = l.pack_on && baseKnown
                const unit = packOn ? stockUnitPlural(l.pack_unit) : basePlural
                const costUnit = packOn ? stockUnitShort(l.pack_unit) : (baseKnown ? stockUnitShort(baseUnit) : 'unidad')
                const isLast = i === lines.length - 1
                const touched = !!(l.product_id || l.qty !== '' || l.new_name.trim() || l.unit_cost !== '' || l.gift)
                const lineErr = tried && (touched || lines.length === 1)
                  ? validateReceiveLine(l)
                  : { product: null, qty: null, cost: null }
                const costCurrency = isNew ? (l.new_currency || defaultCurrency) : (p?.currency || '')
                return (
                  <div
                    key={l.key}
                    ref={isLast ? lastLineRef : null}
                    className="space-y-3 rounded-lg border p-3"
                    data-testid="receive-line"
                  >
                    <div className="flex items-end gap-2">
                      <div className="grid min-w-0 flex-1 gap-2">
                        <Label htmlFor={`${l.key}-name`}>
                          {isNew ? 'Producto nuevo' : 'Producto'} {lines.length > 1 ? `#${i + 1}` : ''}<Req />
                        </Label>
                        {isNew ? (
                          <Input
                            id={`${l.key}-name`}
                            
                            aria-invalid={!!lineErr.product}
                            placeholder="Nombre, ej. Azúcar blanca"
                            value={l.new_name}
                            onChange={(e) => setLine(l.key, { new_name: e.target.value })}
                          />
                        ) : (
                          <CategoryCombobox
                            value={l.product_id}
                            onChange={(v) => { setLine(l.key, { product_id: v }); if (v) prefillPresentation(l.key, v) }}
                            options={optionsFor(l.key)}
                            placeholder="Busca un producto…"
                            searchPlaceholder="Buscar producto…"
                            emptyText="Sin productos"
                          />
                        )}
                        <FieldError id={`${l.key}-prod-err`} msg={lineErr.product} />
                      </div>
                      {lines.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-11 w-11 shrink-0"
                          aria-label={`Quitar producto ${i + 1}`}
                          onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                    <button
                      type="button"
                      className="text-left text-xs font-medium text-primary underline-offset-2 hover:underline"
                      onClick={() => setLine(l.key, isNew
                        ? { mode: 'existing', new_name: '' }
                        : { mode: 'new', product_id: '' })}
                    >
                      {isNew ? 'Elegir uno que ya existe' : '¿No está en la lista? Crear producto nuevo'}
                    </button>
                    {!isNew && p && typeof formatCurrency === 'function' && (
                      <p className="text-[11px] leading-snug text-muted-foreground">
                        Actual: {p.is_for_sale === false
                          ? 'uso interno'
                          : `precio ${formatCurrency(p.unit_price, p.currency)}`}
                        {' · '}costo prom. {Number(p.avg_cost) > 0 ? formatCurrency(p.avg_cost, p.currency) : '—'}
                        {' · '}stock {p.stock} {stockUnitPlural(p.stock_unit)}
                      </p>
                    )}

                    {isNew && (
                      <div className="grid grid-cols-1 gap-3 rounded-lg bg-muted/40 p-3 sm:grid-cols-2">
                        <div className="grid gap-2">
                          <Label htmlFor={`${l.key}-unit`}>¿Cómo lo vendes?</Label>
                          <Select value={l.new_unit} onValueChange={(v) => setLine(l.key, { new_unit: v })}>
                            <SelectTrigger id={`${l.key}-unit`} ><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {STOCK_UNITS.map((u) => (
                                <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="grid gap-2">
                          <Label htmlFor={`${l.key}-price`}>{`Precio de venta por ${stockUnitShort(l.new_unit)}`}</Label>
                          <div className="flex gap-2">
                          <Input
                            id={`${l.key}-price`}
                            type="number"
                            min="0"
                            step="0.01"
                            inputMode="decimal"
                            
                            placeholder="Opcional"
                            value={l.new_price}
                            onChange={(e) => setLine(l.key, { new_price: e.target.value })}
                          />
                          <Select
                            value={l.new_currency || defaultCurrency}
                            onValueChange={(v) => setLine(l.key, { new_currency: v })}
                          >
                            <SelectTrigger className="w-24 shrink-0" aria-label="Moneda del precio"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {[...new Set([defaultCurrency, ...currencyCodes])].map((c) => (
                                <SelectItem key={c} value={c}>{c}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          </div>
                        </div>
                        <p className="text-[11px] leading-snug text-muted-foreground sm:col-span-2">
                          Sin precio, el producto no se ofrece a los clientes hasta que se lo pongas en su ficha.
                        </p>
                      </div>
                    )}

                    {baseKnown && (
                      <div className="space-y-2">
                        <label className="flex min-h-11 items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            className="h-4 w-4 accent-primary"
                            checked={l.pack_on}
                            onChange={(e) => setLine(l.key, { pack_on: e.target.checked })}
                          />
                          {`Llegó en sacos, cajas u otra presentación (se vende por ${stockUnitShort(baseUnit)})`}
                        </label>
                        {packOn && (
                          <div className="grid grid-cols-1 gap-3 rounded-lg bg-muted/40 p-3 sm:grid-cols-2">
                            <div className="grid gap-2">
                              <Label htmlFor={`${l.key}-pack`}>¿En qué llegó?</Label>
                              <Select value={l.pack_unit} onValueChange={(v) => setLine(l.key, { pack_unit: v })}>
                                <SelectTrigger id={`${l.key}-pack`} ><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  {STOCK_UNITS.filter((u) => isPackagedUnit(u.value)).map((u) => (
                                    <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="grid gap-2">
                              <Label htmlFor={`${l.key}-factor`}>{`¿Cuántas ${basePlural} trae cada ${stockUnitShort(l.pack_unit)}?`}</Label>
                              <Input
                                id={`${l.key}-factor`}
                                type="number"
                                min="0"
                                step="any"
                                inputMode="decimal"
                                
                                placeholder="Ej. 100"
                                value={l.factor}
                                onChange={(e) => setLine(l.key, { factor: e.target.value })}
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-3">
                      {extras && (
                        <div className="grid gap-2">
                          <Label htmlFor={`${l.key}-doc`}>Según documento{unit ? ` (${unit})` : ''}</Label>
                          <Input
                            id={`${l.key}-doc`}
                            type="number"
                            min="0"
                            inputMode="decimal"
                            
                            placeholder="Opcional"
                            value={l.qty_documented}
                            onChange={(e) => setLine(l.key, { qty_documented: e.target.value })}
                          />
                        </div>
                      )}
                      <div className="grid gap-2">
                        <Label htmlFor={`${l.key}-qty`}>Recibido{unit ? ` (${unit})` : ''}<Req /></Label>
                        <Input
                          id={`${l.key}-qty`}
                          type="number"
                          min="0"
                          step="any"
                          inputMode="decimal"
                          
                          aria-invalid={!!lineErr.qty}
                          value={l.qty}
                          onChange={(e) => setLine(l.key, { qty: e.target.value })}
                        />
                        <FieldError id={`${l.key}-qty-err`} msg={lineErr.qty} />
                      </div>
                      <div className="grid gap-2">
                        <Label htmlFor={`${l.key}-cost`}>{`Costo por ${costUnit}${costCurrency ? ` (${costCurrency})` : ''}`}<Req /></Label>
                        <Input
                          id={`${l.key}-cost`}
                          type="number"
                          min="0"
                          step="0.01"
                          inputMode="decimal"
                          
                          aria-invalid={!!lineErr.cost}
                          disabled={l.gift}
                          value={l.gift ? '' : l.unit_cost}
                          placeholder={l.gift ? '0 (regalo)' : undefined}
                          onChange={(e) => setLine(l.key, { unit_cost: e.target.value })}
                        />
                        <FieldError id={`${l.key}-cost-err`} msg={lineErr.cost} />
                      </div>
                      <div className="grid gap-2">
                        <Label htmlFor={`${l.key}-lot`}>Lote (opcional)</Label>
                        <Input
                          id={`${l.key}-lot`}
                          
                          value={l.lot_text}
                          onChange={(e) => setLine(l.key, { lot_text: e.target.value })}
                        />
                      </div>
                    </div>
                    <label className="flex min-h-11 items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-primary"
                        checked={l.gift}
                        onChange={(e) => setLine(l.key, { gift: e.target.checked, unit_cost: '' })}
                      />
                      Es un regalo o donación (costo 0)
                    </label>
                    {packOn && describeConversion({ qty: l.qty, factor: l.factor, packPlural: unit, basePlural }) && (
                      <p className="rounded-lg bg-primary/10 px-3 py-2 text-sm font-medium" data-testid="receive-conversion">
                        {describeConversion({ qty: l.qty, factor: l.factor, packPlural: unit, basePlural })}
                        {l.unit_cost !== '' && parseFactor(l.factor)
                          ? ` · cada ${stockUnitShort(baseUnit)} cuesta ${Math.round((Number(l.unit_cost) / parseFactor(l.factor)) * 10000) / 10000}`
                          : ''}
                      </p>
                    )}
                    {extras && <DifferenceHint documented={l.qty_documented} received={l.qty} />}
                  </div>
                )
              })}
              <Button type="button" variant="outline" className="w-full gap-2" onClick={addLine}>
                <Plus className="h-4 w-4" aria-hidden="true" /> Añadir otro producto
              </Button>
            </section>

            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-11 w-full justify-between whitespace-normal px-3 py-2 text-left text-sm font-semibold text-foreground"
              aria-expanded={showMore}
              aria-controls="recibir-mas-opciones"
              onClick={() => setShowMore((v) => !v)}
            >
              <span>{showMore ? 'Menos opciones' : 'Más opciones'}<span className="mt-0.5 block font-normal text-sm text-foreground/75">{extras ? 'transportista, quien entrega y recibe, observaciones' : 'observaciones'}</span></span>
              <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 transition-transform ${showMore ? 'rotate-180' : ''}`} />
            </Button>

            {showMore && (
              <div id="recibir-mas-opciones" className="space-y-5">
                {extras && (
<section className="space-y-3">
                <h3 className="text-sm font-semibold">Entrega y recepción</h3>
                <div className="grid gap-2">
                  <Label htmlFor="rcv-carrier">Transportista</Label>
                  <Input id="rcv-carrier"  value={header.carrier_name} onChange={(e) => setH({ carrier_name: e.target.value })} />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <Label htmlFor="rcv-by">Quien entrega</Label>
                    <Input id="rcv-by"  value={header.delivered_by_name} onChange={(e) => setH({ delivered_by_name: e.target.value })} />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="rcv-to">Quien recibe</Label>
                    <Input id="rcv-to"  value={header.received_by_name} onChange={(e) => setH({ received_by_name: e.target.value })} />
                  </div>
                </div>
              </section>
                )}
                <div className="grid gap-2">
                  <Label htmlFor="rcv-notes">Observaciones</Label>
                  <Input id="rcv-notes" value={header.notes} onChange={(e) => setH({ notes: e.target.value })} />
                </div>
              </div>
            )}

            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline"  onClick={() => onOpenChange(false)}>
                Cancelar
              </Button>
              <Button type="submit"  loading={loading} disabled={!online}>
                {loading ? 'Guardando...' : 'Registrar recepción'}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
