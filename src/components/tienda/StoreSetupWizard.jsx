import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, Check, ChevronLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { supabase } from '@/config/supabase'
import { BasicFields } from './StoreSettingsFields'

export const SETUP_STEPS = ['Datos del negocio', 'Productos', 'Publicar']

// Barra de progreso + pasos. Los pasos ya alcanzados se pueden tocar para volver.
function Progress({ step, onGo }) {
  return (
    <div className="space-y-3">
      <div
        role="progressbar" aria-label="Progreso de la configuración"
        aria-valuemin={1} aria-valuemax={SETUP_STEPS.length} aria-valuenow={step + 1}
        aria-valuetext={`Paso ${step + 1} de ${SETUP_STEPS.length}: ${SETUP_STEPS[step]}`}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${((step + 1) / SETUP_STEPS.length) * 100}%` }} />
      </div>
      <ol className="grid grid-cols-3 gap-2">
        {SETUP_STEPS.map((label, i) => {
          const done = i < step
          const current = i === step
          return (
            <li key={label} className="min-w-0">
              <button
                type="button" disabled={i > step} onClick={() => onGo(i)}
                aria-current={current ? 'step' : undefined}
                className="flex min-h-11 w-full min-w-0 flex-col items-center gap-1 text-center disabled:cursor-default"
              >
                <span className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold ${
                  done || current ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'
                }`}>
                  {done ? <Check className="h-4 w-4" aria-hidden="true" /> : i + 1}
                </span>
                <span className={`w-full truncate text-xs ${current ? 'font-medium text-foreground' : 'text-muted-foreground'}`}>{label}</span>
              </button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

function Check1({ ok, children }) {
  return (
    <li className="flex items-start gap-2 text-sm">
      {ok
        ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
        : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />}
      <span className="min-w-0 break-words">{children}</span>
    </li>
  )
}

// Asistente «Datos del negocio → Productos → Publicar» para la tienda sin publicar.
// Reutiliza los mismos campos, validaciones y guardados que Ajustes (sección «basico»).
export default function StoreSetupWizard({ sf, publish, productsSlot }) {
  const { settings, businessId } = sf
  const [step, setStep] = useState(() => (settings.catalog_slug ? 1 : 0))

  // Solo para avisar en el último paso; si falla la consulta, no bloquea nada.
  const productsQuery = useQuery({
    queryKey: ['store-setup-product-count', businessId],
    queryFn: async () => {
      const { count, error } = await supabase
        .from('products').select('id', { count: 'exact', head: true })
        .eq('user_id', businessId).eq('is_for_sale', true)
      if (error) throw error
      return count || 0
    },
    enabled: Boolean(businessId) && step === 2,
  })

  const dirty = sf.dirty('basico')
  const blocked = Boolean(sf.error('basico')) || !sf.form.slug

  const saveAndContinue = async () => {
    if (!dirty || (await sf.save('basico'))) setStep(1)
  }
  const publishNow = () => publish.request(true)

  const link = settings.catalog_slug ? `/tienda/${settings.catalog_slug}` : null

  return (
    <div className="mx-auto w-full max-w-2xl space-y-5">
      <Card>
        <CardContent className="space-y-6 p-4 sm:p-6">
          <Progress step={step} onGo={setStep} />

          {step === 0 && (
            <section className="space-y-5" aria-labelledby="setup-step-title">
              <div>
                <h2 id="setup-step-title" className="text-lg font-semibold">Datos del negocio</h2>
                <p className="mt-1 text-sm text-muted-foreground">Lo mínimo para tener tu enlace. Lo demás lo ajustas después en «Ajustes».</p>
              </div>
              <BasicFields sf={sf} />
              <Button className="h-11 w-full sm:w-auto" onClick={saveAndContinue} loading={sf.saving} disabled={blocked || sf.saving}>
                Guardar y continuar
              </Button>
            </section>
          )}

          {step === 1 && (
            <section className="space-y-5" aria-labelledby="setup-step-title">
              <div>
                <h2 id="setup-step-title" className="text-lg font-semibold">Productos</h2>
                <p className="mt-1 text-sm text-muted-foreground">Elige qué se vende en la tienda y añade una foto a cada producto.</p>
              </div>
              {productsSlot}
              <div className="flex flex-col-reverse gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
                <Button variant="ghost" className="h-11 gap-1" onClick={() => setStep(0)}>
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />Atrás
                </Button>
                <Button className="h-11 w-full sm:w-auto" onClick={() => setStep(2)}>Continuar</Button>
              </div>
            </section>
          )}

          {step === 2 && (
            <section className="space-y-5" aria-labelledby="setup-step-title">
              <div>
                <h2 id="setup-step-title" className="text-lg font-semibold">Publicar</h2>
                <p className="mt-1 text-sm text-muted-foreground">Al publicar, cualquiera con tu enlace podrá ver la tienda y hacer pedidos.</p>
              </div>
              <ul className="space-y-2 rounded-lg bg-muted/40 p-4">
                <Check1 ok={Boolean(link)}>{link ? <>Enlace: <strong>{link}</strong></> : 'Falta el enlace de la tienda'}</Check1>
                <Check1 ok={Boolean(settings.store_whatsapp)}>
                  {settings.store_whatsapp ? 'WhatsApp para recibir pedidos' : 'Sin WhatsApp: los clientes no podrán escribirte'}
                </Check1>
                {productsQuery.data != null && (
                  <Check1 ok={productsQuery.data > 0}>
                    {productsQuery.data > 0 ? `${productsQuery.data} producto(s) a la venta` : 'Aún no hay productos a la venta'}
                  </Check1>
                )}
              </ul>
              <div className="flex flex-col-reverse gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
                <Button variant="ghost" className="h-11 gap-1" onClick={() => setStep(1)}>
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />Atrás
                </Button>
                <Button className="h-11 w-full sm:w-auto" onClick={publishNow} loading={publish.pending} disabled={!link || publish.pending}>
                  Publicar tienda
                </Button>
              </div>
            </section>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
