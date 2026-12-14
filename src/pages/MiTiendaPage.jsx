import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import {
  BarChart3, Bell, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Crown, ExternalLink, Image, Link2, Loader2, MapPin, MessageCircle,
  Package, Plus, Search, Settings, ShoppingBag, Store, Trash2, Truck, Upload, Wallet, X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { useBusiness } from '@/context/BusinessContext'
import { useSubscription } from '@/context/SubscriptionContext'
import { useCurrency } from '@/context/CurrencyContext'
import {
  getStoreSettings, listStoreOrders, saveStoreSettings, saveStorePublished,
  uploadStoreBanner, uploadProductImage,
  acceptStoreOrder, rejectStoreOrder, listStoreAccounts,
  listStoreZones, saveStoreZone, deleteStoreZone,
  deleteStoreZonesByMunicipio, toggleStoreZonesMunicipio, saveStoreLocation,
} from '@/services/store'
import { formatCatalogPrice, isValidCatalogSlug } from '@/utils/publicCatalog'
import { stockUnitPlural, stockUnitShort } from '@/utils/stockUnit'
import { saleQuotaStatus } from '@/utils/saleQuota'
import { isPrepared, saleChannelLabel } from '@/utils/preparedProducts'
import { supportsPreparedProducts } from '@/services/preparedProducts'
import {
  PreparedCounterEditor, PreparedEditButton, PreparedProductDialog,
} from '@/components/tienda/PreparedProducts'
import { resolveStoreTab } from '@/utils/storeTabs'
import StoreStatsPanel from '@/components/tienda/StoreStatsPanel'
import {
  ARCHIVE_AFTER_DAYS, ORDERS_PAGE_SIZE, countOrdersByFilter, matchesOrderFilter, paginate,
} from '@/utils/orderArchive'
import OrderDeliveryLine from '@/components/tienda/OrderDeliveryLine'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'
import { supabase } from '@/config/supabase'
import { useNotifications } from '@/context/NotificationsContext'

const supportsNotifications = typeof Notification !== 'undefined'

function parseCoords(input) {
  if (!input?.trim()) return null
  const direct = input.match(/(-?\d+\.?\d+)\s*[,\s]\s*(-?\d+\.?\d+)/)
  if (direct) {
    const lat = parseFloat(direct[1])
    const lng = parseFloat(direct[2])
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) return { lat, lng }
  }
  const urlMatch = input.match(/@(-?\d+\.?\d+),(-?\d+\.?\d+)/)
  if (urlMatch) return { lat: parseFloat(urlMatch[1]), lng: parseFloat(urlMatch[2]) }
  return null
}

function mapEmbedUrl(lat, lng) {
  const d = 0.01
  return (
    `https://www.openstreetmap.org/export/embed.html` +
    `?bbox=${(lng - d).toFixed(5)},${(lat - d).toFixed(5)},${(lng + d).toFixed(5)},${(lat + d).toFixed(5)}` +
    `&layer=mapnik&marker=${lat},${lng}`
  )
}

const ORDER_STATUS = {
  pending:  { label: 'Pendiente',    variant: 'outline' },
  accepted: { label: 'Aceptada',     variant: 'secondary' },
  rejected: { label: 'No aceptada',  variant: 'destructive' },
}

// Pendientes primero (es lo que hay que atender) y «Todos» al final.
const ORDER_FILTERS = [
  { value: 'pending', label: 'Pendientes' },
  { value: 'accepted', label: 'Aceptadas' },
  { value: 'rejected', label: 'No aceptadas' },
  { value: 'archived', label: 'Archivadas' },
  { value: 'all', label: 'Todos' },
]

// Total del pedido agrupado por moneda (no mezcla CUP y USD).
function orderTotalsLabel(order) {
  const byCurrency = {}
  for (const item of order.items || []) {
    byCurrency[item.currency] = (byCurrency[item.currency] || 0) + Number(item.unit_price) * Number(item.quantity)
  }
  return Object.entries(byCurrency)
    .map(([currency, amount]) => formatCatalogPrice(amount, currency))
    .join(' · ')
}

// Tiempo transcurrido legible para escanear la cola de pedidos.
function orderTimeAgo(iso) {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (min < 1) return 'ahora mismo'
  if (min < 60) return `hace ${min} min`
  const hrs = Math.round(min / 60)
  if (hrs < 24) return `hace ${hrs} h`
  const days = Math.round(hrs / 24)
  if (days < 7) return `hace ${days} d`
  return new Date(iso).toLocaleDateString('es-CU', { day: '2-digit', month: 'short' })
}

// Enlace de WhatsApp al cliente, solo si su contacto parece un teléfono.
// Asume prefijo Cuba (53) cuando el número local no trae código de país.
function orderWhatsappUrl(order) {
  const raw = String(order.customer_contact || '')
  if (raw.includes('@')) return null
  let digits = raw.replace(/\D/g, '')
  if (digits.length < 8 || digits.length > 15) return null
  if (digits.length === 8) digits = `53${digits}`
  const body = `Hola ${order.customer_name || ''}, te escribo por tu pedido #${order.order_number ?? ''} en la tienda.`
  return `https://wa.me/${digits}?text=${encodeURIComponent(body.trim())}`
}

function EliteUpsell() {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center px-4 py-16 text-center">
      <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-2xl bg-primary/10">
        <Crown className="h-10 w-10 text-primary" aria-hidden="true" />
      </div>
      <h2 className="text-2xl font-bold tracking-tight">Sitio Web — plan Élite</h2>
      <p className="mt-3 max-w-md text-muted-foreground">
        Crea una tienda online con fotos de productos, categorías, carrito y pedidos vía WhatsApp.
        Disponible en el plan <strong>Élite</strong>.
      </p>
      <Button className="mt-6" asChild>
        <a href="/cuenta/plan">Ver planes</a>
      </Button>
    </div>
  )
}

function ZonesEditor({ businessId, currencyCodes }) {
  const queryClient = useQueryClient()
  const zonesKey = ['store-zones', businessId]
  const zonesQuery = useQuery({
    queryKey: zonesKey,
    queryFn: () => listStoreZones(businessId),
    enabled: Boolean(businessId),
  })
  const zones = useMemo(() => zonesQuery.data || [], [zonesQuery.data])
  const defaultCurrency = currencyCodes[0] || 'CUP'

  // Group flat list by municipio for display
  const grouped = useMemo(() => {
    const map = new Map()
    for (const z of zones) {
      if (!map.has(z.municipio)) map.set(z.municipio, [])
      map.get(z.municipio).push(z)
    }
    return [...map.entries()].map(([municipio, zoneList]) => ({ municipio, zoneList }))
  }, [zones])

  const invalidate = () => queryClient.invalidateQueries({ queryKey: zonesKey })

  const saveZoneMutation = useMutation({
    mutationFn: (vars) => saveStoreZone({ businessId, ...vars }),
    onSuccess: () => { invalidate(); notify.success('Zona guardada') },
    onError: (err) => notify.error(getSupabaseErrorMessage(err)),
  })
  const deleteZoneMutation = useMutation({
    mutationFn: (id) => deleteStoreZone(id),
    onSuccess: () => { invalidate(); notify.success('Zona eliminada') },
    onError: (err) => notify.error(getSupabaseErrorMessage(err)),
  })
  const deleteMunicipioMutation = useMutation({
    mutationFn: (mun) => deleteStoreZonesByMunicipio(businessId, mun),
    onSuccess: () => { invalidate(); notify.success('Municipio eliminado') },
    onError: (err) => notify.error(getSupabaseErrorMessage(err)),
  })
  const toggleMunicipioMutation = useMutation({
    mutationFn: ({ municipio, active }) => toggleStoreZonesMunicipio(businessId, municipio, active),
    onSuccess: () => invalidate(),
    onError: (err) => notify.error(getSupabaseErrorMessage(err)),
  })

  const saving = saveZoneMutation.isPending

  // Add zone to existing municipio (inline expand)
  const [expandAdd, setExpandAdd] = useState(null)
  const [addZona, setAddZona] = useState('')
  const [addFee, setAddFee] = useState('')
  const [addCurrency, setAddCurrency] = useState(defaultCurrency)
  const startAddTo = (mun) => { setExpandAdd(mun); setAddZona(''); setAddFee(''); setAddCurrency(defaultCurrency) }
  const submitAddZone = async (mun) => {
    try {
      await saveZoneMutation.mutateAsync({ municipio: mun, zona: addZona, fee: addFee, currency: addCurrency })
      setExpandAdd(null)
    } catch {}
  }

  // Inline edit zone fee/currency (click on zone chip)
  const [editId, setEditId] = useState(null)
  const [editFee, setEditFee] = useState('')
  const [editCurrency, setEditCurrency] = useState('')
  const startEdit = (zone) => { setEditId(zone.id); setEditFee(String(zone.fee)); setEditCurrency(zone.currency) }
  const submitEdit = async (zone) => {
    try {
      await saveZoneMutation.mutateAsync({
        id: zone.id, municipio: zone.municipio, zona: zone.zona,
        fee: editFee, currency: editCurrency, active: zone.active,
      })
      setEditId(null)
    } catch {}
  }

  // New municipio form
  const [newMunicipio, setNewMunicipio] = useState('')
  const [newMode, setNewMode] = useState('flat') // 'flat' | 'zones'
  const [newFlatFee, setNewFlatFee] = useState('')
  const [newFlatCurrency, setNewFlatCurrency] = useState(defaultCurrency)
  const [newZoneRows, setNewZoneRows] = useState([{ zona: '', fee: '', currency: defaultCurrency }])
  const addZoneRow = () => setNewZoneRows((r) => [...r, { zona: '', fee: '', currency: defaultCurrency }])
  const removeZoneRow = (i) => setNewZoneRows((r) => r.filter((_, idx) => idx !== i))
  const updateZoneRow = (i, patch) => setNewZoneRows((r) => r.map((row, idx) => (idx === i ? { ...row, ...patch } : row)))

  const canAddMunicipio = newMunicipio.trim() && (
    newMode === 'flat'
      ? newFlatFee !== ''
      : newZoneRows.some((r) => r.zona.trim() && r.fee !== '')
  )

  const submitNewMunicipio = async () => {
    if (!canAddMunicipio) return
    try {
      if (newMode === 'flat') {
        await saveZoneMutation.mutateAsync({
          municipio: newMunicipio.trim(), zona: 'General', fee: newFlatFee, currency: newFlatCurrency,
        })
      } else {
        const valid = newZoneRows.filter((r) => r.zona.trim() && r.fee !== '')
        for (const row of valid) {
          await saveZoneMutation.mutateAsync({
            municipio: newMunicipio.trim(), zona: row.zona.trim(), fee: row.fee, currency: row.currency,
          })
        }
      }
      setNewMunicipio('')
      setNewFlatFee('')
      setNewZoneRows([{ zona: '', fee: '', currency: defaultCurrency }])
    } catch {}
  }

  if (zonesQuery.isLoading) {
    return <div className="flex justify-center py-4"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden="true" /></div>
  }

  return (
    <div className="space-y-3">
      {/* Grouped list */}
      {grouped.length > 0 && (
        <ul className="divide-y overflow-hidden rounded-xl border">
          {grouped.map(({ municipio, zoneList }) => {
            const allActive = zoneList.every((z) => z.active)
            return (
              <li key={municipio} className="space-y-2 p-3 sm:p-4">
                {/* Municipio header */}
                <div className="flex items-center gap-2">
                  <p className="min-w-0 flex-1 truncate text-sm font-semibold">{municipio}</p>
                  <button
                    type="button"
                    onClick={() => startAddTo(municipio)}
                    className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted/70"
                    aria-label={`Añadir zona a ${municipio}`}
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />Zona
                  </button>
                  <Switch
                    checked={allActive}
                    onCheckedChange={(v) => toggleMunicipioMutation.mutate({ municipio, active: v })}
                    aria-label={`${municipio} activo`}
                  />
                  <Button
                    type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-destructive"
                    onClick={() => deleteMunicipioMutation.mutate(municipio)}
                    aria-label={`Eliminar municipio ${municipio}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>

                {/* Zone chips */}
                <div className="flex flex-wrap gap-1.5 pl-0.5">
                  {zoneList.map((zone) =>
                    editId === zone.id ? (
                      /* Editing this zone */
                      <div key={zone.id} className="flex items-center gap-1.5 rounded-full border bg-background px-2.5 py-1">
                        <span className="shrink-0 text-[11px] text-muted-foreground">
                          {zone.zona === 'General' ? 'Tarifa única' : zone.zona}:
                        </span>
                        <input
                          type="number" inputMode="decimal" min="0" step="0.01"
                          value={editFee}
                          onChange={(e) => setEditFee(e.target.value)}
                          className="h-5 w-16 rounded border bg-background px-1 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                          aria-label="Precio"
                        />
                        <select
                          value={editCurrency}
                          onChange={(e) => setEditCurrency(e.target.value)}
                          className="h-5 rounded border bg-background px-1 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                        >
                          {currencyCodes.map((c) => <option key={c} value={c}>{c}</option>)}
                        </select>
                        <button type="button" onClick={() => submitEdit(zone)} disabled={saving}
                          className="text-primary hover:text-primary/80 disabled:opacity-50" aria-label="Guardar">
                          <Check className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <button type="button" onClick={() => setEditId(null)}
                          className="text-muted-foreground hover:text-foreground" aria-label="Cancelar">
                          <X className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </div>
                    ) : (
                      /* Zone chip — click to edit, × to delete */
                      <button
                        key={zone.id}
                        type="button"
                        onClick={() => startEdit(zone)}
                        className={`group inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-colors hover:bg-muted ${!zone.active ? 'opacity-45' : ''}`}
                        aria-label={`Editar zona ${zone.zona === 'General' ? 'tarifa única' : zone.zona}`}
                      >
                        <span className="font-medium">{zone.zona === 'General' ? 'Tarifa única' : zone.zona}</span>
                        <span className="text-muted-foreground">{formatCatalogPrice(zone.fee, zone.currency)}</span>
                        <span
                          role="button"
                          aria-label={`Eliminar zona ${zone.zona}`}
                          onClick={(e) => { e.stopPropagation(); deleteZoneMutation.mutate(zone.id) }}
                          className="cursor-pointer text-muted-foreground/50 transition-colors hover:text-destructive"
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                        </span>
                      </button>
                    )
                  )}
                </div>

                {/* Inline add-zone form */}
                {expandAdd === municipio && (
                  <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-muted/20 p-2">
                    <div className="min-w-28 flex-1">
                      <Input
                        placeholder="Zona / reparto" value={addZona}
                        onChange={(e) => setAddZona(e.target.value)}
                        className="h-8 text-sm" aria-label="Zona"
                      />
                    </div>
                    <Input
                      type="number" inputMode="decimal" min="0" step="0.01"
                      placeholder="Precio" value={addFee}
                      onChange={(e) => setAddFee(e.target.value)}
                      className="h-8 w-24 text-sm" aria-label="Precio"
                    />
                    <select
                      value={addCurrency} onChange={(e) => setAddCurrency(e.target.value)}
                      className="h-8 rounded-md border bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                      {currencyCodes.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <div className="flex gap-1.5">
                      <Button type="button" size="sm" className="h-8"
                        disabled={saving || !addZona.trim() || addFee === ''}
                        onClick={() => submitAddZone(municipio)}>
                        Añadir
                      </Button>
                      <Button type="button" size="sm" variant="ghost" className="h-8" onClick={() => setExpandAdd(null)}>
                        Cancelar
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {grouped.length === 0 && (
        <p className="rounded-lg bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          Sin zonas. El cliente verá "a consultar" y lo coordinas por WhatsApp.
        </p>
      )}

      {/* Add new municipio */}
      <div className="space-y-3 rounded-xl border border-dashed p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Añadir municipio</p>
        <Input
          placeholder="Nombre del municipio" value={newMunicipio}
          onChange={(e) => setNewMunicipio(e.target.value)}
          className="h-9" aria-label="Municipio"
        />

        {/* Mode toggle */}
        <div className="flex gap-1 rounded-lg bg-muted p-1">
          {[{ key: 'flat', label: 'Precio único' }, { key: 'zones', label: 'Por zonas' }].map(({ key, label }) => (
            <button
              key={key} type="button" onClick={() => setNewMode(key)}
              className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                newMode === key ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {newMode === 'flat' ? (
          <div className="flex gap-2">
            <Input
              type="number" inputMode="decimal" min="0" step="0.01"
              placeholder="Precio" value={newFlatFee}
              onChange={(e) => setNewFlatFee(e.target.value)}
              className="h-9 flex-1" aria-label="Precio único para todo el municipio"
            />
            <select
              value={newFlatCurrency} onChange={(e) => setNewFlatCurrency(e.target.value)}
              className="h-9 rounded-md border bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              aria-label="Moneda"
            >
              {currencyCodes.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        ) : (
          <div className="space-y-2">
            {newZoneRows.map((row, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <Input
                  placeholder="Zona / reparto" value={row.zona}
                  onChange={(e) => updateZoneRow(i, { zona: e.target.value })}
                  className="h-9 min-w-28 flex-1" aria-label={`Zona ${i + 1}`}
                />
                <Input
                  type="number" inputMode="decimal" min="0" step="0.01"
                  placeholder="Precio" value={row.fee}
                  onChange={(e) => updateZoneRow(i, { fee: e.target.value })}
                  className="h-9 w-24" aria-label={`Precio zona ${i + 1}`}
                />
                <select
                  value={row.currency} onChange={(e) => updateZoneRow(i, { currency: e.target.value })}
                  className="h-9 rounded-md border bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  {currencyCodes.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                {newZoneRows.length > 1 && (
                  <Button type="button" variant="ghost" size="icon" className="h-9 w-9 text-muted-foreground" onClick={() => removeZoneRow(i)}>
                    <X className="h-4 w-4" aria-hidden="true" />
                  </Button>
                )}
              </div>
            ))}
            <Button type="button" variant="ghost" size="sm" className="gap-1 text-xs text-muted-foreground" onClick={addZoneRow}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />Añadir otra zona
            </Button>
          </div>
        )}

        <div className="flex justify-end">
          <Button type="button" size="sm" className="gap-1.5" disabled={!canAddMunicipio || saving} onClick={submitNewMunicipio}>
            <Plus className="h-4 w-4" aria-hidden="true" />Añadir municipio
          </Button>
        </div>
      </div>
    </div>
  )
}

function StoreConfig({ businessId, settings, storeUrl, onSaved }) {
  const [published, setPublished] = useState(settings.store_enabled || false)
  const [storeName, setStoreName] = useState(settings.store_name || '')
  const [ticker, setTicker] = useState(settings.store_ticker || '')
  const [slug, setSlug] = useState(settings.catalog_slug || '')
  const [whatsapp, setWhatsapp] = useState(settings.store_whatsapp || '')
  const [color, setColor] = useState(settings.store_color || '#006c4e')
  const [tagline, setTagline] = useState(settings.store_tagline || '')
  const [address, setAddress] = useState(settings.store_address || '')
  const [phone, setPhone] = useState(settings.store_phone || '')
  const [email, setEmail] = useState(settings.store_email || '')
  const [hours, setHours] = useState(settings.store_hours || '')
  const [instagram, setInstagram] = useState(settings.store_instagram || '')
  const [facebook, setFacebook] = useState(settings.store_facebook || '')
  const [deliveryPickup, setDeliveryPickup] = useState(settings.delivery_pickup ?? true)
  const [deliveryShipping, setDeliveryShipping] = useState(settings.delivery_shipping ?? false)
  const [incomeAccounts, setIncomeAccounts] = useState(settings.store_income_accounts || {})
  const [bannerUploading, setBannerUploading] = useState(false)
  const bannerRef = useRef(null)

  const [locationInput, setLocationInput] = useState(() => {
    if (settings.store_lat != null && settings.store_lng != null) {
      return `${Number(settings.store_lat).toFixed(6)}, ${Number(settings.store_lng).toFixed(6)}`
    }
    return ''
  })
  const [parsedCoords, setParsedCoords] = useState(() => {
    if (settings.store_lat != null && settings.store_lng != null) {
      return { lat: Number(settings.store_lat), lng: Number(settings.store_lng) }
    }
    return null
  })
  const handleLocationChange = (value) => {
    setLocationInput(value)
    setParsedCoords(parseCoords(value))
  }

  const saveLocationMutation = useMutation({
    mutationFn: () => saveStoreLocation({ businessId, lat: parsedCoords?.lat ?? null, lng: parsedCoords?.lng ?? null }),
    onSuccess: (data) => { onSaved(data); notify.success('Ubicación guardada') },
    onError: (err) => notify.error(getSupabaseErrorMessage(err)),
  })

  const accountsQuery = useQuery({
    queryKey: ['store-accounts', businessId],
    queryFn: () => listStoreAccounts(businessId),
    enabled: Boolean(businessId),
  })
  const accounts = useMemo(() => accountsQuery.data || [], [accountsQuery.data])
  const accountCurrencies = useMemo(
    () => [...new Set(accounts.map((a) => a.currency_code))],
    [accounts],
  )
  const { businessCurrencies } = useCurrency()
  const currencyCodes = useMemo(() => {
    const fromBiz = (businessCurrencies || [])
      .map((c) => c?.code || c?.currency_code || c?.currency?.code)
      .filter(Boolean)
    const union = [...new Set([...fromBiz, ...accountCurrencies])]
    return union.length ? union : ['CUP', 'USD']
  }, [businessCurrencies, accountCurrencies])

  const slugIsValid = slug === '' || isValidCatalogSlug(slug)
  const deliveryValid = deliveryPickup || deliveryShipping

  // Normaliza { moneda: id } a solo entradas con caja (números) para comparar/guardar.
  const normalizeAccounts = (obj) => JSON.stringify(
    Object.fromEntries(
      Object.entries(obj || {})
        .filter(([, id]) => id != null && id !== '')
        .map(([c, id]) => [c, Number(id)])
        .sort(([a], [b]) => a.localeCompare(b)),
    ),
  )

  const isDirty =
    published !== settings.store_enabled ||
    storeName !== (settings.store_name || '') ||
    ticker !== (settings.store_ticker || '') ||
    slug !== (settings.catalog_slug || '') ||
    whatsapp !== (settings.store_whatsapp || '') ||
    color !== (settings.store_color || '#006c4e') ||
    tagline !== (settings.store_tagline || '') ||
    address !== (settings.store_address || '') ||
    phone !== (settings.store_phone || '') ||
    email !== (settings.store_email || '') ||
    hours !== (settings.store_hours || '') ||
    instagram !== (settings.store_instagram || '') ||
    facebook !== (settings.store_facebook || '') ||
    deliveryPickup !== (settings.delivery_pickup ?? true) ||
    deliveryShipping !== (settings.delivery_shipping ?? false) ||
    normalizeAccounts(incomeAccounts) !== normalizeAccounts(settings.store_income_accounts)

  const canSave = isDirty && slugIsValid && deliveryValid && !(published && !slug)

  const saveMutation = useMutation({
    mutationFn: () => saveStoreSettings({
      businessId, published, slug, storeName, whatsapp, color, tagline,
      address, phone, email, hours, instagram, facebook,
      deliveryPickup, deliveryShipping, incomeAccounts, ticker,
    }),
    onSuccess: (data) => {
      onSaved(data)
      notify.success('Configuración guardada')
    },
    onError: (err) => {
      if (err?.code === '23505') {
        notify.error('Ese enlace ya está en uso', { description: 'Prueba con otro nombre para tu tienda.' })
        return
      }
      notify.error(getSupabaseErrorMessage(err))
    },
  })

  // «Publicar tienda» se guarda solo al mover el interruptor (sin botón «Guardar cambios»).
  // Solo toca ese dato: lo demás del formulario sigue pendiente hasta que lo guardes.
  const publishMutation = useMutation({
    mutationFn: (next) => saveStorePublished({ businessId, published: next }),
    onSuccess: (data, next) => {
      onSaved({ ...settings, ...data })
      notify.success(next ? 'Tienda publicada' : 'Tienda oculta')
    },
    onError: (err, next) => {
      setPublished(!next)
      notify.error(getSupabaseErrorMessage(err))
    },
  })

  const handlePublishedChange = (next) => {
    if (publishMutation.isPending) return
    if (next && !settings.catalog_slug) {
      notify.error('Primero guarda el enlace de tu tienda', {
        description: 'Escribe el enlace arriba y pulsa «Guardar cambios»; después podrás publicarla.',
      })
      return
    }
    setPublished(next)
    publishMutation.mutate(next)
  }

  const copyStoreUrl = async () => {
    if (!storeUrl) return
    try {
      await navigator.clipboard.writeText(storeUrl)
      notify.success('Enlace copiado')
    } catch {
      notify.error('No se pudo copiar', { description: 'Selecciona y copia la dirección mostrada.' })
    }
  }

  const handleBannerUpload = async (file) => {
    if (!file) return
    setBannerUploading(true)
    try {
      await uploadStoreBanner({ businessId, file })
      const { data: fresh } = await supabase
        .from('business_settings')
        .select('store_banner_url')
        .eq('user_id', businessId)
        .single()
      onSaved({ ...settings, store_banner_url: fresh?.store_banner_url })
      notify.success('Banner actualizado')
    } catch (err) {
      notify.error(getSupabaseErrorMessage(err))
    } finally {
      setBannerUploading(false)
    }
  }

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Settings className="h-4 w-4" aria-hidden="true" />
            Configuración de la tienda
          </CardTitle>
          <CardDescription>
            Activa la tienda y configura los datos que verán tus clientes.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {/* Nombre publico */}
          <div className="space-y-1.5">
            <Label htmlFor="store-name">Nombre de la tienda</Label>
            <Input
              id="store-name"
              placeholder="Ej: El Impacto"
              maxLength={80}
              value={storeName}
              onChange={(e) => setStoreName(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Nombre que ven los clientes en la tienda. Si lo dejas en blanco se usa el nombre del negocio en Gestia.
            </p>
          </div>

          {/* Enlace de la tienda */}
          <div className="space-y-2">
            <Label htmlFor="store-slug">Enlace de tu tienda</Label>
            <div className="flex items-center overflow-hidden rounded-md border focus-within:ring-1 focus-within:ring-ring">
              <span className="flex items-center gap-1.5 whitespace-nowrap border-r bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
                <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                /tienda/
              </span>
              <Input
                id="store-slug"
                value={slug}
                maxLength={50}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="nombre-de-tu-tienda"
                className="border-0 focus-visible:ring-0"
                onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                aria-invalid={!slugIsValid}
              />
            </div>
            {!slugIsValid && (
              <p className="text-sm text-destructive">
                Usa minúsculas, números y guiones; sin empezar ni terminar con guion.
              </p>
            )}
          </div>

          {/* Publicar tienda */}
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="store-published">Publicar tienda</Label>
              <p className="text-sm text-muted-foreground">
                Cuando está activa, cualquiera con el enlace puede ver tu tienda y hacer pedidos.
              Se guarda al instante.
              </p>
            </div>
            <Switch
              id="store-published"
              checked={published}
              onCheckedChange={handlePublishedChange}
              disabled={publishMutation.isPending}
            />
          </div>

          {published && !slug && (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
              Define un enlace arriba para poder publicar la tienda.
            </p>
          )}

          {storeUrl && (
            <div className="flex min-w-0 flex-col gap-2 rounded-md bg-muted/40 p-3 sm:flex-row sm:items-center sm:justify-between">
              <a
                className="min-w-0 break-all text-sm font-medium text-primary underline-offset-4 hover:underline"
                href={storeUrl}
                target="_blank"
                rel="noreferrer"
              >
                {storeUrl}
              </a>
              <div className="flex shrink-0 gap-2">
                <Button variant="outline" size="sm" onClick={copyStoreUrl}>
                  <Copy className="mr-2 h-4 w-4" aria-hidden="true" />
                  Copiar
                </Button>
                <Button variant="outline" size="icon" asChild aria-label="Abrir tienda pública">
                  <a href={storeUrl} target="_blank" rel="noreferrer">
                    <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  </a>
                </Button>
              </div>
            </div>
          )}

          {/* Entrega */}
          <div className="space-y-3 border-t pt-5">
            <div className="flex items-center gap-2">
              <Truck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <h3 className="text-sm font-semibold">Entrega</h3>
            </div>
            <p className="-mt-2 text-xs text-muted-foreground">
              Elige cómo recibe el cliente su pedido. El costo de mensajería se coordina aparte con el mensajero.
            </p>
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="delivery-pickup" className="flex items-center gap-2 font-normal">
                <Store className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                Recogida en tienda
              </Label>
              <Switch id="delivery-pickup" checked={deliveryPickup} onCheckedChange={setDeliveryPickup} />
            </div>
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="delivery-shipping" className="flex items-center gap-2 font-normal">
                <Truck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                Entrega por mensajería
              </Label>
              <Switch id="delivery-shipping" checked={deliveryShipping} onCheckedChange={setDeliveryShipping} />
            </div>
            {!deliveryValid && (
              <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
                Activa al menos una forma de entrega.
              </p>
            )}
          </div>

          {/* Zonas de entrega (solo si hay mensajería) */}
          {deliveryShipping && (
            <div className="space-y-3 border-t pt-5">
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <h3 className="text-sm font-semibold">Zonas de entrega y costo</h3>
              </div>
              <p className="-mt-2 text-xs text-muted-foreground">
                Define el costo de mensajería por municipio y zona. El cliente elige su zona al comprar y ve el costo al instante.
              </p>
              <ZonesEditor businessId={businessId} currencyCodes={currencyCodes} />
            </div>
          )}

          {/* Caja de ingresos */}
          <div className="space-y-3 border-t pt-5">
            <div className="flex items-center gap-2">
              <Wallet className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <h3 className="text-sm font-semibold">Caja de ingresos de la tienda</h3>
            </div>
            <p className="-mt-2 text-xs text-muted-foreground">
              Al aceptar un pedido, la venta se registra como ingreso en esta caja según la moneda.
            </p>
            {accountCurrencies.length === 0 ? (
              <p className="rounded-md bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                Aún no tienes cajas. Se usará <strong>Efectivo</strong> por moneda cuando exista.
              </p>
            ) : (
              <div className="space-y-2">
                {accountCurrencies.map((cur) => (
                  <div key={cur} className="grid grid-cols-[4rem_1fr] items-center gap-3">
                    <Label htmlFor={`income-acc-${cur}`} className="font-normal">{cur}</Label>
                    <select
                      id={`income-acc-${cur}`}
                      className="h-10 w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                      value={String(incomeAccounts[cur] ?? '')}
                      onChange={(e) => setIncomeAccounts((prev) => ({ ...prev, [cur]: e.target.value }))}
                    >
                      <option value="">Automática (Efectivo {cur})</option>
                      {accounts.filter((a) => a.currency_code === cur).map((a) => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* WhatsApp */}
          <div className="space-y-1.5">
            <Label htmlFor="store-whatsapp">Número de WhatsApp</Label>
            <div className="flex items-center gap-2">
              <MessageCircle className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <Input
                id="store-whatsapp"
                type="tel"
                placeholder="+53 55555555"
                maxLength={20}
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Incluye el código de país. Los clientes podrán escribirte directamente.
            </p>
          </div>

          {/* Tagline */}
          <div className="space-y-1.5">
            <Label htmlFor="store-tagline">Eslogan</Label>
            <Input
              id="store-tagline"
              placeholder="El mejor producto de la ciudad"
              maxLength={120}
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
            />
          </div>

          {/* Cinta publicitaria */}
          <div className="space-y-1.5">
            <Label htmlFor="store-ticker">Cinta publicitaria</Label>
            <textarea
              id="store-ticker"
              rows={3}
              maxLength={800}
              placeholder={"Envios gratis los sabados\nNuevos productos cada semana\nPregunta por ofertas"}
              className="w-full resize-none rounded-md border bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={ticker}
              onChange={(e) => setTicker(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Cada linea es un anuncio que desfila en la tienda de derecha a izquierda. Deja en blanco para no mostrar cinta.
            </p>
          </div>

          {/* Color */}
          <div className="space-y-1.5">
            <Label htmlFor="store-color">Color principal</Label>
            <div className="flex items-center gap-3">
              <input
                id="store-color"
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="h-10 w-10 cursor-pointer rounded border p-0.5"
              />
              <span className="font-mono text-sm text-muted-foreground">{color}</span>
              <span className="text-xs text-muted-foreground">Define los botones y acentos de tu tienda.</span>
            </div>
          </div>

          {/* Información de contacto */}
          <div className="space-y-4 border-t pt-5">
            <div className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <h3 className="text-sm font-semibold">Información de contacto</h3>
            </div>
            <p className="-mt-2 text-xs text-muted-foreground">
              Aparece en el pie de tu tienda. Deja en blanco lo que no quieras mostrar.
            </p>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="store-address">Dirección</Label>
                <Input id="store-address" maxLength={200} placeholder="Calle, número, municipio"
                  value={address} onChange={(e) => setAddress(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="store-phone">Teléfono</Label>
                <Input id="store-phone" type="tel" maxLength={30} placeholder="+53 5555 5555"
                  value={phone} onChange={(e) => setPhone(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="store-email">Correo</Label>
                <Input id="store-email" type="email" maxLength={120} placeholder="tienda@correo.com"
                  value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="store-hours">Horario</Label>
                <Textarea id="store-hours" rows={2} maxLength={200} placeholder="Lun–Sáb 9:00–18:00"
                  value={hours} onChange={(e) => setHours(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="store-instagram">Instagram</Label>
                <Input id="store-instagram" maxLength={120} placeholder="@tutienda"
                  value={instagram} onChange={(e) => setInstagram(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="store-facebook">Facebook</Label>
                <Input id="store-facebook" maxLength={120} placeholder="tutienda"
                  value={facebook} onChange={(e) => setFacebook(e.target.value)} />
              </div>
            </div>
          </div>

          <Button
            onClick={() => saveMutation.mutate()}
            loading={saveMutation.isPending}
            disabled={!canSave || saveMutation.isPending}
          >
            Guardar cambios
          </Button>
        </CardContent>
      </Card>

      {/* Banner */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Image className="h-4 w-4" aria-hidden="true" />
            Banner de portada
          </CardTitle>
          <CardDescription>
            Imagen que aparece en la parte superior de tu tienda. Recomendado: 1200×400 px.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {settings.store_banner_url && (
            <div className="overflow-hidden rounded-lg border">
              <img
                src={settings.store_banner_url}
                alt="Banner de la tienda"
                className="h-44 w-full object-cover sm:h-64"
              />
            </div>
          )}
          <input
            ref={bannerRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => handleBannerUpload(e.target.files?.[0])}
          />
          <Button
            variant="outline"
            onClick={() => bannerRef.current?.click()}
            disabled={bannerUploading}
          >
            {bannerUploading
              ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />Subiendo…</>
              : <><Upload className="mr-2 h-4 w-4" aria-hidden="true" />{settings.store_banner_url ? 'Cambiar banner' : 'Subir banner'}</>
            }
          </Button>
        </CardContent>
      </Card>

      {/* Ubicación de la tienda */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MapPin className="h-4 w-4" aria-hidden="true" />
            Ubicación en el mapa
          </CardTitle>
          <CardDescription>
            Muestra dónde está tu tienda con un mapa interactivo.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-lg border bg-muted/30 px-4 py-3 space-y-2">
            <p className="text-sm font-medium">¿Cómo obtener las coordenadas?</p>
            <ol className="list-decimal list-inside space-y-1 text-xs text-muted-foreground">
              <li>Abre <strong>Google Maps</strong> (maps.google.com) en tu celular o computadora.</li>
              <li>Busca o ubica la dirección de tu tienda.</li>
              <li>Mantén presionado ese punto en el mapa (toca prolongado en móvil, clic derecho en computadora).</li>
              <li>Aparecen dos números separados por coma, como <strong>23.1234, -82.3456</strong>. Toca esos números para copiarlos.</li>
              <li>Pega los números en el campo de abajo y pulsa <strong>Guardar ubicación</strong>.</li>
            </ol>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="store-coords">Coordenadas de la tienda</Label>
            <Input
              id="store-coords"
              placeholder="23.1234, -82.3456"
              value={locationInput}
              onChange={(e) => handleLocationChange(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
            {locationInput.trim() && !parsedCoords && (
              <p className="text-sm text-destructive">
                Formato no reconocido. Las URLs cortas (maps.app.goo.gl) no funcionan — copia los números directamente desde Google Maps (ej: 23.1234, -82.3456).
              </p>
            )}
          </div>

          {parsedCoords && (
            <div className="overflow-hidden rounded-xl border">
              <iframe
                key={`${parsedCoords.lat},${parsedCoords.lng}`}
                src={mapEmbedUrl(parsedCoords.lat, parsedCoords.lng)}
                width="100%"
                height="340"
                style={{ border: 0, display: 'block' }}
                loading="lazy"
                title="Mapa de la tienda"
                aria-label="Mapa de ubicación de la tienda"
              />
            </div>
          )}

          <Button
            variant="outline"
            disabled={!parsedCoords || saveLocationMutation.isPending}
            loading={saveLocationMutation.isPending}
            onClick={() => saveLocationMutation.mutate()}
          >
            <MapPin className="mr-2 h-4 w-4" aria-hidden="true" />
            Guardar ubicación
          </Button>
        </CardContent>
      </Card>

      {/* Enlace */}
      {storeUrl && (
        <Card>
          <CardContent className="flex items-center justify-between gap-3 py-4">
            <a
              href={storeUrl}
              target="_blank"
              rel="noreferrer"
              className="min-w-0 break-all text-sm font-medium text-primary underline-offset-4 hover:underline"
            >
              {storeUrl}
            </a>
            <Button variant="outline" size="icon" asChild aria-label="Abrir tienda pública">
              <a href={storeUrl} target="_blank" rel="noreferrer">
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

function StoreOrders({ businessId }) {
  const queryClient = useQueryClient()
  const ordersKey = ['store-orders', businessId]

  const ordersQuery = useQuery({
    queryKey: ordersKey,
    queryFn: () => listStoreOrders(businessId),
    enabled: Boolean(businessId),
  })

  const statusMutation = useMutation({
    mutationFn: ({ orderId, status }) =>
      status === 'accepted' ? acceptStoreOrder(orderId) : rejectStoreOrder(orderId),
    onSuccess: (_data, { status }) => {
      queryClient.invalidateQueries({ queryKey: ordersKey })
      if (status === 'accepted') {
        // La venta tocó stock y finanzas: refresca esas vistas.
        queryClient.invalidateQueries({ queryKey: ['store-products', businessId] })
        queryClient.invalidateQueries({ queryKey: ['dashboard'] })
        queryClient.invalidateQueries({ queryKey: ['transactions'] })
        queryClient.invalidateQueries({ queryKey: ['products'] })
        queryClient.invalidateQueries({ queryKey: ['accounts'] })
        notify.success('Pedido aceptado', {
          description: 'La venta se registró en Finanzas y se descontó del stock.',
        })
      } else {
        notify.success('Pedido rechazado')
      }
    },
    onError: (err) => notify.error(getSupabaseErrorMessage(err)),
  })

  const [notifPermission, setNotifPermission] = useState(
    supportsNotifications ? Notification.permission : 'denied',
  )

  const { available: centerAvailable } = useNotifications()
  const centerAvailableRef = useRef(centerAvailable)
  useEffect(() => {
    centerAvailableRef.current = centerAvailable
  }, [centerAvailable])

  // Realtime: recarga la lista y avisa al llegar un pedido de la tienda, sin F5.
  useEffect(() => {
    if (!businessId) return
    const channel = supabase
      .channel(`store-orders-${businessId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'catalog_orders', filter: `business_id=eq.${businessId}` },
        (payload) => {
          if (payload.new?.source !== 'tienda') return
          queryClient.invalidateQueries({ queryKey: ['store-orders', businessId] })
          const name = payload.new?.customer_name || 'Un cliente'
          // Con el centro de notificaciones el aviso en pantalla (toast + campana) lo da él;
          // aquí queda el aviso nativo del navegador y, sin el centro, el toast de siempre.
          if (supportsNotifications && Notification.permission === 'granted') {
            new Notification('Nuevo pedido en tu tienda', { body: `${name} quiere hacer un pedido` })
          } else if (!centerAvailableRef.current) {
            notify.info('Nuevo pedido recibido', { description: name })
          }
        },
      )
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [businessId, queryClient])

  const requestNotifPermission = async () => {
    if (!supportsNotifications) return
    const perm = await Notification.requestPermission()
    setNotifPermission(perm)
    if (perm === 'granted') notify.success('Notificaciones activadas')
  }

  const notifBanner = supportsNotifications && notifPermission !== 'granted' ? (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed p-3">
      <div className="flex min-w-0 items-center gap-2 text-sm">
        <Bell className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="text-muted-foreground">
          {notifPermission === 'denied'
            ? 'Notificaciones bloqueadas en este navegador.'
            : 'Recibe un aviso al llegar un pedido.'}
        </span>
      </div>
      {notifPermission !== 'denied' && (
        <Button size="sm" variant="outline" className="shrink-0" onClick={requestNotifPermission}>Activar</Button>
      )}
    </div>
  ) : null

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('pending')
  const [page, setPage] = useState(1)
  const listTopRef = useRef(null)
  const [expanded, setExpanded] = useState(() => new Set())

  const toggleExpanded = useCallback((id) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const orders = useMemo(() => ordersQuery.data || [], [ordersQuery.data])
  const counts = useMemo(() => countOrdersByFilter(orders), [orders])

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase().replace(/^#/, '')
    const now = Date.now()
    return orders.filter((order) => {
      if (!matchesOrderFilter(order, statusFilter, now)) return false
      if (!term) return true
      return (
        String(order.order_number ?? '').includes(term)
        || (order.customer_name || '').toLowerCase().includes(term)
        || (order.customer_contact || '').toLowerCase().includes(term)
      )
    })
  }, [orders, search, statusFilter])

  const pageData = useMemo(() => paginate(filtered, page, ORDERS_PAGE_SIZE), [filtered, page])
  const goToPage = (next) => {
    setPage(next)
    listTopRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
  }

  if (ordersQuery.isLoading) {
    return <p className="text-sm text-muted-foreground">Cargando pedidos…</p>
  }

  if (ordersQuery.isError) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-destructive">No se pudieron cargar los pedidos.</p>
        <Button variant="outline" size="sm" onClick={() => ordersQuery.refetch()}>Reintentar</Button>
      </div>
    )
  }

  if (!ordersQuery.data?.length) {
    return (
      <div className="space-y-4">
        {notifBanner}
        <div className="rounded-xl border border-dashed py-12 text-center">
          <ShoppingBag className="mx-auto mb-3 h-8 w-8 text-muted-foreground/40" aria-hidden="true" />
          <p className="font-medium text-muted-foreground">Aún no hay pedidos</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Cuando un cliente envíe un pedido desde tu tienda, aparecerá aquí.
          </p>
        </div>
      </div>
    )
  }

  const isPending = statusMutation.isPending

  return (
    <div className="space-y-4">
      {notifBanner}

      {/* Buscador */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1) }}
          placeholder="Buscar por número, cliente o contacto…"
          className="pl-9 pr-9"
          inputMode="search"
          aria-label="Buscar pedidos"
        />
        {search && (
          <button
            type="button"
            onClick={() => { setSearch(''); setPage(1) }}
            aria-label="Limpiar búsqueda"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-muted"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Filtros por estado */}
      <div className="flex flex-wrap gap-2">
        {ORDER_FILTERS.map((f) => {
          const active = statusFilter === f.value
          return (
            <button
              key={f.value}
              type="button"
              onClick={() => { setStatusFilter(f.value); setPage(1) }}
              aria-pressed={active}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                active
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-background text-muted-foreground hover:bg-muted'
              }`}
            >
              {f.label}
              <span className={`tabular-nums ${active ? 'text-primary-foreground/80' : 'text-muted-foreground/70'}`}>
                {counts[f.value]}
              </span>
            </button>
          )
        })}
      </div>

      <p className="text-xs text-muted-foreground">
        Los pedidos aceptados o no aceptados pasan solos a «Archivadas» a los {ARCHIVE_AFTER_DAYS} días.
        No se borran: siguen en «Archivadas» y en «Todos».
      </p>

      {/* Lista de pedidos */}
      <div ref={listTopRef} className="scroll-mt-20" />
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed py-10 text-center text-sm text-muted-foreground">
          {search.trim()
            ? 'No hay pedidos que coincidan con la búsqueda.'
            : statusFilter === 'pending'
              ? 'No tienes pedidos pendientes. ¡Todo al día!'
              : statusFilter === 'archived'
                ? 'Aún no hay pedidos archivados.'
                : 'No hay pedidos en esta lista.'}
        </div>
      ) : (
        <div className="divide-y rounded-xl border">
          {pageData.items.map((order) => {
            const statusInfo = ORDER_STATUS[order.status] || ORDER_STATUS.pending
            const isOpen = expanded.has(order.id)
            const totals = orderTotalsLabel(order)
            const count = order.items?.length || 0
            return (
              <div key={order.id}>
                <button
                  type="button"
                  onClick={() => toggleExpanded(order.id)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center gap-3 p-3 text-left transition-colors hover:bg-muted/50 sm:p-4"
                >
                  <span className="flex h-11 min-w-[2.75rem] shrink-0 items-center justify-center rounded-xl bg-primary px-2 text-base font-bold tabular-nums text-primary-foreground">
                    #{order.order_number ?? '—'}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{order.customer_name}</span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                      {order.customer_contact} · {orderTimeAgo(order.created_at)} · {count} art.{totals ? ` · ${totals}` : ''}
                    </span>
                  </span>
                  <Badge variant={statusInfo.variant} className="shrink-0">{statusInfo.label}</Badge>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${isOpen ? 'rotate-180' : ''}`}
                    aria-hidden="true"
                  />
                </button>

                {isOpen && (
                  <div className="space-y-3 border-t bg-muted/20 px-3 pb-4 pt-3 sm:px-4">
                    <p className="text-xs text-muted-foreground">
                      {new Date(order.created_at).toLocaleString('es-CU')}
                    </p>
                    <ul className="space-y-1 text-sm">
                      {order.items.map((item, i) => (
                        <li key={`${order.id}-${i}`} className="flex flex-wrap justify-between gap-x-3">
                          <span className="min-w-0 break-words">
                            {item.quantity} {Number(item.quantity) === 1
                              ? stockUnitShort(item.stock_unit)
                              : stockUnitPlural(item.stock_unit)} · {item.product_name}
                          </span>
                          <span className="shrink-0 tabular-nums">
                            {formatCatalogPrice(item.unit_price * item.quantity, item.currency)}
                          </span>
                        </li>
                      ))}
                    </ul>

                    <OrderDeliveryLine order={order} />

                    {order.notes && (
                      <p className="whitespace-pre-wrap break-words rounded-lg bg-background px-3 py-2 text-sm">
                        {order.notes}
                      </p>
                    )}

                    {order.status === 'pending' && (
                      <p className="text-xs text-muted-foreground">
                        Las unidades de este pedido están reservadas: no se ofrecen a otros clientes hasta que lo aceptes o no lo aceptes.
                      </p>
                    )}

                    {order.status === 'pending' && (
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <Button
                          className="h-11 px-5 text-sm sm:flex-1"
                          loading={isPending && statusMutation.variables?.orderId === order.id && statusMutation.variables?.status === 'accepted'}
                          disabled={isPending}
                          onClick={() => statusMutation.mutate({ orderId: order.id, status: 'accepted' })}
                        >
                          <Check className="mr-2 h-4 w-4" aria-hidden="true" />
                          Aceptar
                        </Button>
                        <Button
                          variant="outline"
                          className="h-11 px-5 text-sm sm:flex-1"
                          loading={isPending && statusMutation.variables?.orderId === order.id && statusMutation.variables?.status === 'rejected'}
                          disabled={isPending}
                          onClick={() => statusMutation.mutate({ orderId: order.id, status: 'rejected' })}
                        >
                          No aceptar
                        </Button>
                      </div>
                    )}

                    {/* Contacto: ancho completo en teléfono; en tablet/desktop se ajusta al contenido y va a la derecha. */}
                    {orderWhatsappUrl(order) && (
                      <div className="flex sm:justify-end">
                        <Button variant="outline" className="h-11 w-full gap-2 px-5 text-sm sm:w-auto sm:px-6" asChild>
                          <a href={orderWhatsappUrl(order)} target="_blank" rel="noreferrer">
                            <MessageCircle className="h-4 w-4" aria-hidden="true" />
                            Escribir al cliente por WhatsApp
                          </a>
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {pageData.pageCount > 1 && (
        <nav aria-label="Paginación de pedidos" className="flex items-center justify-between gap-2">
          <p className="min-w-0 text-xs text-muted-foreground" aria-live="polite">
            {pageData.from}–{pageData.to} de {pageData.total}
          </p>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-10 gap-1 px-3 coarse:h-11"
              disabled={pageData.page <= 1}
              onClick={() => goToPage(pageData.page - 1)}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              Anterior
            </Button>
            <span className="min-w-[4.5rem] text-center text-xs tabular-nums text-muted-foreground">
              Pág. {pageData.page} de {pageData.pageCount}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-10 gap-1 px-3 coarse:h-11"
              disabled={pageData.page >= pageData.pageCount}
              onClick={() => goToPage(pageData.page + 1)}
            >
              Siguiente
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </nav>
      )}
    </div>
  )
}

const CATALOG_FILTERS = [
  { value: 'all', label: 'Todos' },
  { value: 'warehouse', label: 'De Almacén' },
  { value: 'prepared', label: 'Elaborados' },
]

function StoreProducts({ businessId }) {
  const { businessCurrencies } = useCurrency()
  const [uploadingId, setUploadingId] = useState(null)
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState('all')
  const [dialog, setDialog] = useState({ open: false, product: null })
  const fileRefs = useRef({})

  // ¿Ya está aplicada la migración de elaborados? Si no, la pantalla se ve como siempre.
  const supportQuery = useQuery({
    queryKey: ['prepared-support'],
    queryFn: supportsPreparedProducts,
    staleTime: Infinity,
  })
  const preparedSupported = supportQuery.data === true
  const productsKey = ['store-products', businessId, preparedSupported]

  const productsQuery = useQuery({
    queryKey: productsKey,
    queryFn: async () => {
      let q = supabase
        .from('products')
        .select(preparedSupported
          ? 'id, name, category, unit_price, currency, stock, min_stock, avg_cost, stock_unit, is_for_sale, is_prepared, sale_channel, sale_quota, image_url, description'
          : 'id, name, category, unit_price, currency, stock, stock_unit, is_for_sale, sale_quota, image_url, description')
        .eq('user_id', businessId)
      // Los elaborados pausados siguen visibles aquí para poder reactivarlos.
      q = preparedSupported ? q.or('is_for_sale.eq.true,is_prepared.eq.true') : q.eq('is_for_sale', true)
      const { data, error } = await q.order('name').limit(200)
      if (error) throw error
      return data || []
    },
    enabled: Boolean(businessId) && !supportQuery.isLoading,
  })

  const descMutation = useMutation({
    mutationFn: ({ productId, description }) =>
      supabase.from('products').update({ description }).eq('id', productId).select('id').single()
        .then(({ error }) => { if (error) throw error }),
    onSuccess: () => {
      productsQuery.refetch()
      notify.success('Descripción guardada')
    },
    onError: (err) => notify.error(getSupabaseErrorMessage(err)),
  })

  const handleImageUpload = useCallback(async (product, file) => {
    if (!file) return
    setUploadingId(product.id)
    try {
      await uploadProductImage({ businessId, productId: product.id, file })
      productsQuery.refetch()
      notify.success('Foto actualizada')
    } catch (err) {
      notify.error(getSupabaseErrorMessage(err))
    } finally {
      setUploadingId(null)
    }
  }, [businessId, productsQuery])

  const products = useMemo(() => productsQuery.data || [], [productsQuery.data])
  const preparedCount = useMemo(() => products.filter(isPrepared).length, [products])
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return products.filter((p) => {
      if (kind === 'prepared' && !isPrepared(p)) return false
      if (kind === 'warehouse' && isPrepared(p)) return false
      if (!term) return true
      return (p.name || '').toLowerCase().includes(term) || (p.category || '').toLowerCase().includes(term)
    })
  }, [products, search, kind])

  const openCreate = () => setDialog({ open: true, product: null })
  const openEdit = (product) => setDialog({ open: true, product })

  if (productsQuery.isLoading || supportQuery.isLoading) return <p className="text-sm text-muted-foreground">Cargando productos…</p>
  if (productsQuery.isError) return <p className="text-sm text-destructive">Error al cargar productos.</p>

  const addButton = preparedSupported ? (
    <Button type="button" className="h-11 w-full sm:w-auto" onClick={openCreate}>
      <Plus className="h-4 w-4" aria-hidden="true" />
      Producto elaborado
    </Button>
  ) : null

  const dialogNode = preparedSupported ? (
    <PreparedProductDialog
      open={dialog.open}
      onOpenChange={(open) => setDialog((d) => ({ ...d, open }))}
      product={dialog.product}
      businessId={businessId}
      currencies={businessCurrencies || []}
      productsKey={productsKey}
    />
  ) : null

  if (!productsQuery.data?.length) {
    return (
      <div className="space-y-4">
        {addButton && <div className="flex justify-end">{addButton}</div>}
        <div className="rounded-xl border border-dashed py-12 text-center">
          <Package className="mx-auto mb-3 h-8 w-8 text-muted-foreground/40" aria-hidden="true" />
          <p className="font-medium text-muted-foreground">Sin productos para venta</p>
          <p className="mx-auto mt-1 max-w-sm px-4 text-sm text-muted-foreground">
            {preparedSupported
              ? <>Agrega un <strong>producto elaborado</strong> (café, comida) o activa <strong>para venta</strong> en Almacén.</>
              : <>Activa <strong>para venta</strong> en Almacén para que aparezcan aquí.</>}
          </p>
        </div>
        {dialogNode}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Buscador + alta */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar producto o categoría…"
            className="h-11 pl-9 pr-9"
            inputMode="search"
            aria-label="Buscar productos"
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
        {addButton}
      </div>

      {preparedSupported && (preparedCount > 0 || kind !== 'all') && (
        <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Tipo de producto">
          {CATALOG_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              role="tab"
              aria-selected={kind === f.value}
              onClick={() => setKind(f.value)}
              className={`h-9 shrink-0 rounded-full border px-3.5 text-sm font-medium transition-colors ${
                kind === f.value
                  ? 'border-primary bg-primary/15 font-semibold text-foreground'
                  : 'border-input text-muted-foreground hover:bg-muted'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}

      <p className="text-sm text-muted-foreground">
        {search || kind !== 'all'
          ? `${filtered.length} de ${products.length} producto${products.length !== 1 ? 's' : ''}`
          : `${products.length} producto${products.length !== 1 ? 's' : ''} en el catálogo`}
      </p>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed py-10 text-center text-sm text-muted-foreground">
          Ningún producto coincide con la búsqueda.
        </div>
      ) : (
        <div className="divide-y rounded-xl border">
          {filtered.map((product) => {
            const prepared = isPrepared(product)
            const paused = prepared && product.is_for_sale === false
            const stock = Number(product.stock) || 0
            const unit = stock === 1 ? stockUnitShort(product.stock_unit) : stockUnitPlural(product.stock_unit)
            const quota = saleQuotaStatus(product)
            const hasQuota = quota.kind !== 'unset' && quota.kind !== 'none'
            return (
              <div key={product.id} className={`flex gap-3 p-3 sm:gap-4 sm:p-4 ${paused ? 'opacity-70' : ''}`}>
                {/* Foto */}
                <div
                  className="relative shrink-0 cursor-pointer overflow-hidden rounded-lg border bg-muted"
                  style={{ width: 72, height: 72 }}
                  onClick={() => fileRefs.current[product.id]?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === 'Enter' && fileRefs.current[product.id]?.click()}
                  aria-label={`Cambiar foto de ${product.name}`}
                >
                  {product.image_url ? (
                    <img
                      src={product.image_url}
                      alt={product.name}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-muted-foreground">
                      <Image className="h-5 w-5" aria-hidden="true" />
                      <span className="text-[10px]">Añadir</span>
                    </div>
                  )}
                  {uploadingId === product.id && (
                    <div className="absolute inset-0 flex items-center justify-center bg-background/70">
                      <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                    </div>
                  )}
                  <input
                    ref={(el) => { fileRefs.current[product.id] = el }}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => handleImageUpload(product, e.target.files?.[0])}
                  />
                </div>

                {/* Info + descripción */}
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <p className="min-w-0 break-words font-medium">{product.name}</p>
                    <div className="flex shrink-0 items-center gap-1">
                      <p className="text-sm font-semibold tabular-nums">
                        {formatCatalogPrice(product.unit_price, product.currency)}
                      </p>
                      {prepared && <PreparedEditButton product={product} onEdit={openEdit} />}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {prepared && (
                      <span className="inline-flex items-center rounded-full border border-primary/40 bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-foreground">
                        Elaborado
                      </span>
                    )}
                    {product.category && (
                      <span className="text-xs text-muted-foreground">{product.category}</span>
                    )}
                    {prepared && (
                      <span className="text-xs text-muted-foreground">
                        · {paused ? 'Pausado' : saleChannelLabel(product.sale_channel)}
                      </span>
                    )}
                    {!prepared && (
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          quota.offered > 0 ? 'bg-muted text-muted-foreground' : 'bg-destructive/10 text-destructive'
                        }`}
                      >
                        {stock <= 0
                          ? 'Sin stock'
                          : !hasQuota
                            ? `Stock: ${stock} ${unit}`
                            : quota.offered > 0
                              ? `En la tienda: ${quota.offered} de ${stock} ${unit}`
                              : 'Cupo de venta agotado'}
                      </span>
                    )}
                  </div>
                  {prepared && (
                    <PreparedCounterEditor product={product} businessId={businessId} productsKey={productsKey} />
                  )}
                  <DescriptionInline
                    productId={product.id}
                    initial={product.description || ''}
                    onSave={(description) => descMutation.mutate({ productId: product.id, description })}
                    saving={descMutation.isPending && descMutation.variables?.productId === product.id}
                  />
                </div>
              </div>
            )
          })}
        </div>
      )}
      {dialogNode}
    </div>
  )
}

function DescriptionInline({ productId, initial, onSave, saving }) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(initial)

  useEffect(() => { setValue(initial) }, [initial])

  if (!editing) {
    return (
      <button
        type="button"
        className="text-left text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
        onClick={() => setEditing(true)}
      >
        {initial ? initial.slice(0, 80) + (initial.length > 80 ? '…' : '') : '+ Añadir descripción'}
      </button>
    )
  }

  return (
    <div className="flex gap-2">
      <textarea
        autoFocus
        rows={2}
        maxLength={300}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="flex-1 resize-none rounded-md border bg-background px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
        placeholder="Describe el producto…"
      />
      <div className="flex flex-col gap-1">
        <button
          type="button"
          disabled={saving}
          className="rounded-md bg-primary p-1 text-primary-foreground disabled:opacity-50"
          onClick={() => { onSave(value.trim()); setEditing(false) }}
          aria-label="Guardar descripción"
        >
          {saving ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Check className="h-3 w-3" aria-hidden="true" />}
        </button>
        <button
          type="button"
          className="rounded-md p-1 text-muted-foreground hover:bg-muted"
          onClick={() => { setValue(initial); setEditing(false) }}
          aria-label="Cancelar"
        >
          <X className="h-3 w-3" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}

export default function MiTiendaPage() {
  const { businessId, isOwner } = useBusiness()
  const { subscription } = useSubscription()
  const queryClient = useQueryClient()
  const settingsKey = ['store-settings', businessId]

  // Pestaña activa en la URL (?tab=orders|config|products): los enlaces de las
  // notificaciones abren directamente Pedidos.
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = resolveStoreTab(searchParams.get('tab'))
  const changeTab = useCallback((tab) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      next.set('tab', resolveStoreTab(tab))
      return next
    }, { replace: true })
  }, [setSearchParams])

  const isElite = subscription?.plan_id === 'ultra'

  const settingsQuery = useQuery({
    queryKey: settingsKey,
    queryFn: () => getStoreSettings(businessId),
    enabled: Boolean(businessId && isElite),
  })

  const handleSettingsSaved = useCallback((data) => {
    queryClient.setQueryData(settingsKey, (prev) => ({ ...prev, ...data }))
  }, [queryClient, settingsKey])

  if (!isOwner) {
    return (
      <div className="flex h-64 items-center justify-center text-center px-4">
        <p className="text-muted-foreground">Solo el propietario puede gestionar la tienda.</p>
      </div>
    )
  }

  if (!isElite) return <EliteUpsell />

  const settings = settingsQuery.data
  const storeUrl = settings?.store_enabled && settings?.catalog_slug
    ? `${window.location.origin}/tienda/${settings.catalog_slug}`
    : null

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      {/* Encabezado */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight sm:text-3xl">
          <div className="rounded-lg bg-primary/10 p-2">
            <Store className="h-8 w-8 text-primary" aria-hidden="true" />
          </div>
          Sitio Web
        </h1>
        {settings?.store_enabled && storeUrl && (
          <Button variant="outline" asChild>
            <a href={storeUrl} target="_blank" rel="noreferrer" className="gap-2">
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              Ver tienda pública
            </a>
          </Button>
        )}
      </div>

      {settingsQuery.isLoading ? (
        <div className="flex h-40 items-center justify-center">
          <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
        </div>
      ) : (
        <Tabs value={activeTab} onValueChange={changeTab} className="space-y-5">
          <TabsList className="w-full sm:w-auto">
            <TabsTrigger value="config" className="flex-1 gap-1.5 sm:flex-none">
              <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              Configuración
            </TabsTrigger>
            <TabsTrigger value="orders" className="flex-1 gap-1.5 sm:flex-none">
              <ShoppingBag className="h-3.5 w-3.5" aria-hidden="true" />
              Pedidos
            </TabsTrigger>
            <TabsTrigger value="products" className="flex-1 gap-1.5 sm:flex-none">
              <Package className="h-3.5 w-3.5" aria-hidden="true" />
              Catálogo
            </TabsTrigger>
            <TabsTrigger value="stats" className="flex-1 gap-1.5 sm:flex-none">
              <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
              Estadísticas
            </TabsTrigger>
          </TabsList>

          <TabsContent value="config">
            {settings && (
              <StoreConfig
                businessId={businessId}
                settings={settings}
                storeUrl={storeUrl}
                onSaved={handleSettingsSaved}
              />
            )}
          </TabsContent>

          <TabsContent value="orders">
            <StoreOrders businessId={businessId} />
          </TabsContent>

          <TabsContent value="products">
            <StoreProducts businessId={businessId} />
          </TabsContent>

          <TabsContent value="stats">
            <StoreStatsPanel businessId={businessId} />
          </TabsContent>
        </Tabs>
      )}
    </div>
  )
}
