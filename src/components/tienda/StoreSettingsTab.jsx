import { useSearchParams } from 'react-router-dom'
import { Copy, CreditCard, ExternalLink, Settings, Store, Truck, Wallet, Sliders } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { notify } from '@/services/notifications'
import { SettingsSection, SectionSaveBar } from './SettingsSection'
import { AvanzadoFields, CajasFields, CobrosFields, DatosFields, EntregaFields } from './StoreSettingsFields'

const WARN_CLASS = 'rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-900/20 dark:text-amber-300'

// Pestaña «Ajustes»: estado de publicación arriba y cuatro secciones plegables, cada una
// con su único botón «Guardar cambios» y su estado «Guardado / Sin guardar».
// `limited` (plan Negocio): sin publicar y solo la sección de cajas, que usa el Mostrador.
export default function StoreSettingsTab({ sf, publish, storeUrl, limited = false }) {
  // `?open=cajas` (desde los avisos de configuración) abre esa sección ya desplegada.
  const [searchParams] = useSearchParams()
  const openSection = searchParams.get('open')
  const copyStoreUrl = async () => {
    try {
      await navigator.clipboard.writeText(storeUrl)
      notify.success('Enlace copiado')
    } catch {
      notify.error('No se pudo copiar', { description: 'Selecciona y copia la dirección mostrada.' })
    }
  }

  const allSections = [
    { id: 'datos', icon: Store, title: 'Datos', description: 'Nombre, enlace, WhatsApp y contacto', Fields: DatosFields },
    { id: 'entrega', icon: Truck, title: 'Entrega', description: 'Recogida, mensajería y zonas', Fields: EntregaFields },
    { id: 'cajas', icon: Wallet, title: sf.settings?.channel_accounts !== undefined ? 'Cajas por canal' : 'Cajas por moneda', description: 'Dónde se registra cada venta', Fields: CajasFields },
    { id: 'cobros', icon: CreditCard, title: 'Cobros por transferencia', description: 'Tarjeta, titular y banco', Fields: CobrosFields },
    { id: 'avanzado', icon: Sliders, title: 'Avanzado', description: 'Color, cinta, banner y mapa', Fields: AvanzadoFields },
  ]
  const sections = limited ? allSections.filter((s) => s.id === 'cajas') : allSections
  const defaultSection = limited ? 'cajas' : 'datos'
  // Config de cajas separada por completo: en el Mostrador (limited) solo su caja; en el
  // Sitio Web solo la de la tienda web. Quien tenga ambos (Élite) configura cada una aparte.
  const cajasChannels = limited ? ['mostrador'] : ['tienda']

  return (
    <div className="space-y-4">
      {!limited && (
        <Card>
          <CardContent className="space-y-4 p-4 sm:p-6">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <Label htmlFor="store-published" className="flex items-center gap-2 text-base">
                  <Settings className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  Publicar tienda
                </Label>
                <p className="text-sm text-muted-foreground">
                  Cuando está activa, cualquiera con el enlace puede ver tu tienda y hacer pedidos. Se guarda al instante.
                </p>
              </div>
              <Switch
                id="store-published" checked={publish.checked}
                onCheckedChange={(next) => publish.request(next)}
                disabled={publish.pending}
              />
            </div>

            {sf.form.slug === '' && <p className={WARN_CLASS}>Define el enlace en «Datos» para poder publicar la tienda.</p>}

            {storeUrl && (
              <div className="flex min-w-0 flex-col gap-2 rounded-md bg-muted/40 p-3 sm:flex-row sm:items-center sm:justify-between">
                <a className="min-w-0 break-all text-sm font-medium text-primary underline-offset-4 hover:underline"
                  href={storeUrl} target="_blank" rel="noreferrer">
                  {storeUrl}
                </a>
                <div className="flex shrink-0 gap-2">
                  <Button variant="outline"  onClick={copyStoreUrl}>
                    <Copy className="mr-2 h-4 w-4" aria-hidden="true" />Copiar
                  </Button>
                  <Button variant="outline" size="icon" className="h-11 w-11" asChild aria-label="Abrir tienda pública">
                    <a href={storeUrl} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" aria-hidden="true" /></a>
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {sections.map(({ id, icon, title, description, Fields }) => {
        const dirty = sf.dirty(id)
        return (
          <SettingsSection key={id} id={`ajustes-${id}`} icon={icon} title={title} description={description}
            dirty={dirty} defaultOpen={openSection ? id === openSection : id === defaultSection}>
            <Fields sf={sf} channels={id === 'cajas' ? cajasChannels : undefined} />
            <SectionSaveBar dirty={dirty} saving={sf.saving} blocked={Boolean(sf.error(id))} onSave={() => sf.save(id)} />
          </SettingsSection>
        )
      })}
    </div>
  )
}
