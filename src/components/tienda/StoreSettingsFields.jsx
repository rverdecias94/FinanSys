import { useRef, useState } from 'react'
import { Image, Link2, Loader2, MapPin, MessageCircle, Store, Truck, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { uploadStoreBanner } from '@/services/store'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'
import { supabase } from '@/config/supabase'
import { mapEmbedUrl, parseCoords } from '@/utils/storeSettingsForm'
import ZonesEditor from './ZonesEditor'

const SELECT_CLASS =
  'h-11 w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring'
const WARN_CLASS = 'rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-900/20 dark:text-amber-300'

// Nombre, enlace y WhatsApp: lo mínimo para abrir la tienda (paso 1 del asistente y
// primer bloque de «Datos»). Mismos campos y validaciones en ambos sitios.
export function BasicFields({ sf }) {
  const { form, set } = sf
  const slugInvalid = sf.error('basico') === 'slug'
  return (
    <>
      <div className="space-y-1.5">
        <Label htmlFor="store-name">Nombre de la tienda</Label>
        <Input
          id="store-name"  placeholder="Ej: El Impacto" maxLength={80}
          value={form.storeName} onChange={(e) => set('storeName', e.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          Es lo que ven los clientes. Si lo dejas en blanco se usa el nombre del negocio en Gestia.
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="store-slug">Enlace de tu tienda</Label>
        <div className="flex h-10 min-w-0 items-center overflow-hidden rounded-md border focus-within:ring-1 focus-within:ring-ring">
          <span className="flex h-full shrink-0 items-center gap-1.5 whitespace-nowrap border-r bg-muted/50 px-3 text-sm text-muted-foreground">
            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
            /tienda/
          </span>
          <Input
            id="store-slug" value={form.slug} maxLength={50}
            autoCapitalize="none" autoCorrect="off" spellCheck={false}
            placeholder="nombre-de-tu-tienda"
            className="min-w-0 border-0 focus-visible:ring-0"
            onChange={(e) => set('slug', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
            aria-invalid={slugInvalid}
          />
        </div>
        {slugInvalid && (
          <p className="text-sm text-destructive">
            Usa minúsculas, números y guiones; sin empezar ni terminar con guion.
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="store-whatsapp">Número de WhatsApp</Label>
        <div className="flex items-center gap-2">
          <MessageCircle className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <Input
            id="store-whatsapp"  type="tel" placeholder="+53 55555555" maxLength={20}
            value={form.whatsapp} onChange={(e) => set('whatsapp', e.target.value)}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          Incluye el código de país. Los clientes podrán escribirte directamente.
        </p>
      </div>
    </>
  )
}

export function DatosFields({ sf }) {
  const { form, set } = sf
  return (
    <>
      {/* Nombre | Enlace, WhatsApp | Eslogan (en móvil se apilan). */}
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <BasicFields sf={sf} />
        <div className="space-y-1.5">
          <Label htmlFor="store-tagline">Eslogan</Label>
          <Input
            id="store-tagline"  placeholder="El mejor producto de la ciudad" maxLength={120}
            value={form.tagline} onChange={(e) => set('tagline', e.target.value)}
          />
        </div>
      </div>

      <div className="space-y-4 border-t pt-5">
        <div>
          <h3 className="text-sm font-semibold">Información de contacto</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Aparece en el pie de tu tienda. Deja en blanco lo que no quieras mostrar.
          </p>
        </div>
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="store-address">Dirección</Label>
            <Input id="store-address"  maxLength={200} placeholder="Calle, número, municipio"
              value={form.address} onChange={(e) => set('address', e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="store-phone">Teléfono</Label>
            <Input id="store-phone"  type="tel" maxLength={30} placeholder="+53 5555 5555"
              value={form.phone} onChange={(e) => set('phone', e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="store-email">Correo</Label>
            <Input id="store-email"  type="email" maxLength={120} placeholder="tienda@correo.com"
              value={form.email} onChange={(e) => set('email', e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="store-instagram">Instagram</Label>
            <Input id="store-instagram"  maxLength={120} placeholder="@tutienda"
              value={form.instagram} onChange={(e) => set('instagram', e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="store-facebook">Facebook</Label>
            <Input id="store-facebook"  maxLength={120} placeholder="tutienda"
              value={form.facebook} onChange={(e) => set('facebook', e.target.value)} />
          </div>
          {/* Una línea de alto para emparejar con Facebook; se puede estirar para varias líneas. */}
          <div className="space-y-1.5">
            <Label htmlFor="store-hours">Horario</Label>
            <Textarea id="store-hours" rows={1} maxLength={200} placeholder="Lun–Sáb 9:00–18:00"
              className="min-h-0 h-10 resize-y py-2"
              value={form.hours} onChange={(e) => set('hours', e.target.value)} />
          </div>
        </div>
      </div>
    </>
  )
}

export function EntregaFields({ sf }) {
  const { form, set } = sf
  return (
    <>
      <p className="text-xs text-muted-foreground">
        Elige cómo recibe el cliente su pedido. El costo de mensajería se coordina aparte con el mensajero.
      </p>
      <div className="flex min-h-11 items-center justify-between gap-4">
        <Label htmlFor="delivery-pickup" className="flex items-center gap-2 font-normal">
          <Store className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          Recogida en tienda
        </Label>
        <Switch id="delivery-pickup" checked={form.deliveryPickup} onCheckedChange={(v) => set('deliveryPickup', v)} />
      </div>
      <div className="flex min-h-11 items-center justify-between gap-4">
        <Label htmlFor="delivery-shipping" className="flex items-center gap-2 font-normal">
          <Truck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          Entrega por mensajería
        </Label>
        <Switch id="delivery-shipping" checked={form.deliveryShipping} onCheckedChange={(v) => set('deliveryShipping', v)} />
      </div>
      {sf.error('entrega') === 'delivery' && <p className={WARN_CLASS}>Activa al menos una forma de entrega.</p>}

      {form.deliveryShipping && (
        <div className="space-y-3 border-t pt-5">
          <div className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <h3 className="text-sm font-semibold">Zonas de entrega y costo</h3>
          </div>
          <p className="text-xs text-muted-foreground">
            Define el costo de mensajería por municipio y zona. Cada cambio de zona se guarda al instante.
          </p>
          <ZonesEditor businessId={sf.businessId} currencyCodes={sf.currencyCodes} />
        </div>
      )}
    </>
  )
}

export function CajasFields({ sf }) {
  const { form, set, accountCurrencies, accounts } = sf
  return (
    <>
      <p className="text-xs text-muted-foreground">
        Al aceptar un pedido, la venta se registra como ingreso en la caja de su moneda.
      </p>
      {accountCurrencies.length === 0 ? (
        <p className="rounded-md bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          Aún no tienes cajas. Se usará <strong>Efectivo</strong> por moneda cuando exista.
        </p>
      ) : (
        <div className="space-y-3">
          {accountCurrencies.map((cur) => (
            <div key={cur} className="grid grid-cols-[4rem_1fr] items-center gap-3">
              <Label htmlFor={`income-acc-${cur}`} className="font-normal">{cur}</Label>
              <select
                id={`income-acc-${cur}`}
                className={SELECT_CLASS}
                value={String(form.incomeAccounts[cur] ?? '')}
                onChange={(e) => set('incomeAccounts', { ...form.incomeAccounts, [cur]: e.target.value })}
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
    </>
  )
}

export function AvanzadoFields({ sf }) {
  const { form, set, settings, businessId, onSaved } = sf
  const [bannerUploading, setBannerUploading] = useState(false)
  const bannerRef = useRef(null)
  const coords = parseCoords(form.locationInput)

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
    <>
      <div className="space-y-1.5">
        <Label htmlFor="store-color">Color principal</Label>
        <div className="flex items-center gap-3">
          <input
            id="store-color" type="color" value={form.color}
            onChange={(e) => set('color', e.target.value)}
            className="h-11 w-11 shrink-0 cursor-pointer rounded border p-0.5"
          />
          <span className="min-w-0 text-xs text-muted-foreground">Define los botones y acentos de tu tienda.</span>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="store-ticker">Cinta publicitaria</Label>
        <Textarea
          id="store-ticker" rows={3} maxLength={800} className="resize-none"
          placeholder={'Envíos gratis los sábados\nNuevos productos cada semana\nPregunta por ofertas'}
          value={form.ticker} onChange={(e) => set('ticker', e.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          Cada línea es un anuncio que desfila en la tienda. Deja en blanco para no mostrar cinta.
        </p>
      </div>

      <div className="space-y-3 border-t pt-5">
        <div className="flex items-center gap-2">
          <Image className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <h3 className="text-sm font-semibold">Banner de portada</h3>
        </div>
        <p className="text-xs text-muted-foreground">
          Se guarda al elegir la imagen. Recomendado: 1200×400 px.
        </p>
        {settings.store_banner_url && (
          <div className="overflow-hidden rounded-lg border">
            <img src={settings.store_banner_url} alt="Banner de la tienda" className="h-44 w-full object-cover sm:h-64" />
          </div>
        )}
        <input
          ref={bannerRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
          onChange={(e) => handleBannerUpload(e.target.files?.[0])}
        />
        <Button variant="outline"  onClick={() => bannerRef.current?.click()} disabled={bannerUploading}>
          {bannerUploading
            ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />Subiendo…</>
            : <><Upload className="mr-2 h-4 w-4" aria-hidden="true" />{settings.store_banner_url ? 'Cambiar banner' : 'Subir banner'}</>}
        </Button>
      </div>

      <div className="space-y-3 border-t pt-5">
        <div className="flex items-center gap-2">
          <MapPin className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <h3 className="text-sm font-semibold">Ubicación en el mapa</h3>
        </div>
        <details className="rounded-lg border bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
          <summary className="cursor-pointer text-sm font-medium text-foreground">¿Cómo obtener las coordenadas?</summary>
          <ol className="mt-2 list-inside list-decimal space-y-1">
            <li>Abre <strong>Google Maps</strong> (maps.google.com) en tu celular o computadora.</li>
            <li>Busca o ubica la dirección de tu tienda.</li>
            <li>Mantén presionado ese punto en el mapa (toque prolongado en móvil, clic derecho en computadora).</li>
            <li>Aparecen dos números separados por coma, como <strong>23.1234, -82.3456</strong>. Tócalos para copiarlos.</li>
            <li>Pega los números en el campo de abajo y pulsa <strong>Guardar cambios</strong>.</li>
          </ol>
        </details>
        <div className="space-y-1.5">
          <Label htmlFor="store-coords">Coordenadas de la tienda</Label>
          <Input
            id="store-coords"  placeholder="23.1234, -82.3456"
            value={form.locationInput} onChange={(e) => set('locationInput', e.target.value)}
            autoComplete="off" spellCheck={false}
          />
          {sf.error('avanzado') === 'coords' && (
            <p className="text-sm text-destructive">
              Formato no reconocido. Las URLs cortas (maps.app.goo.gl) no funcionan — copia los números directamente desde Google Maps (ej: 23.1234, -82.3456).
            </p>
          )}
        </div>
        {coords && (
          <div className="overflow-hidden rounded-xl border">
            <iframe
              key={`${coords.lat},${coords.lng}`}
              src={mapEmbedUrl(coords.lat, coords.lng)}
              className="block h-72 w-full border-0"
              loading="lazy"
              title="Mapa de la tienda"
            />
          </div>
        )}
      </div>
    </>
  )
}
